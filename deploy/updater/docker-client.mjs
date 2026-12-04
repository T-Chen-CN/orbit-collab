import http from "node:http";

/**
 * Stateful demuxer for Docker Engine multiplexed stream frames (Tty: false).
 * Frame format: [streamType(1), 0, 0, 0, lengthBE(4), payload(length)].
 */
export function createDockerStreamDemuxer({ onStdout, onStderr }) {
  let headerBuf = Buffer.alloc(0);
  let currentType = 0;
  let remaining = 0;

  return {
    push(chunk) {
      let buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      let offset = 0;

      while (offset < buf.length) {
        if (remaining > 0) {
          const take = Math.min(remaining, buf.length - offset);
          const slice = buf.subarray(offset, offset + take);
          offset += take;
          remaining -= take;
          if (currentType === 1) {
            onStdout?.(slice);
          } else if (currentType === 2) {
            onStderr?.(slice);
          }
          continue;
        }

        const needed = 8 - headerBuf.length;
        const available = buf.length - offset;
        if (available < needed) {
          headerBuf = Buffer.concat([headerBuf, buf.subarray(offset)]);
          offset = buf.length;
          break;
        }

        const header =
          headerBuf.length > 0
            ? Buffer.concat([headerBuf, buf.subarray(offset, offset + needed)])
            : buf.subarray(offset, offset + 8);
        offset += needed;
        headerBuf = Buffer.alloc(0);

        currentType = header[0];
        remaining = header.readUInt32BE(4);
      }
    },
    end() {
      headerBuf = Buffer.alloc(0);
      remaining = 0;
    },
  };
}

export function demuxDockerLogBuffer(buf) {
  if (!buf || buf.length === 0) return "";
  // Detect multiplexed Docker header: [1|2, 0, 0, 0, lenBE(4)]
  const looksMultiplexed =
    buf.length >= 8 &&
    (buf[0] === 1 || buf[0] === 2) &&
    buf[1] === 0 &&
    buf[2] === 0 &&
    buf[3] === 0 &&
    8 + buf.readUInt32BE(4) <= buf.length;

  if (!looksMultiplexed) {
    return buf.toString("utf8");
  }

  const parts = [];
  const demuxer = createDockerStreamDemuxer({
    onStdout: (c) => parts.push(c),
    onStderr: (c) => parts.push(c),
  });
  demuxer.push(buf);
  demuxer.end();
  return Buffer.concat(parts).toString("utf8");
}

export function encodeRegistryAuth({ username, password, serveraddress = "ghcr.io" }) {
  if (!username || !password) return null;
  const payload = JSON.stringify({ username, password, serveraddress });
  return Buffer.from(payload, "utf8").toString("base64");
}

function enc(value) {
  return encodeURIComponent(String(value));
}

function extractDockerError(rawText, status) {
  if (!rawText) return `Docker API error (HTTP ${status})`;
  try {
    const parsed = JSON.parse(rawText);
    if (typeof parsed?.message === "string" && parsed.message.trim()) {
      return parsed.message.trim();
    }
  } catch {
    // plain text error
  }
  return rawText.trim().slice(0, 400) || `Docker API error (HTTP ${status})`;
}

export class DockerApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "DockerApiError";
    this.status = status;
  }
}

export class DockerClient {
  constructor(options = {}) {
    this.socketPath = options.socketPath ?? "/var/run/docker.sock";
    this.host = options.host ?? null;
    this.port = options.port ?? null;
  }

  _buildRequestOptions(method, path, headers = {}) {
    const base = this.host
      ? { host: this.host, port: this.port ?? 2375 }
      : { socketPath: this.socketPath };
    return {
      ...base,
      method,
      path,
      headers: {
        Host: "localhost",
        ...headers,
      },
    };
  }

  requestBuffer(method, path, { body, headers = {}, timeoutMs = 30_000 } = {}) {
    return new Promise((resolve, reject) => {
      const payload =
        body === undefined
          ? null
          : Buffer.isBuffer(body)
            ? body
            : Buffer.from(typeof body === "string" ? body : JSON.stringify(body), "utf8");

      const reqHeaders = { ...headers };
      if (payload !== null) {
        if (!reqHeaders["Content-Type"]) {
          reqHeaders["Content-Type"] = "application/json";
        }
        reqHeaders["Content-Length"] = String(payload.length);
      }

      const req = http.request(this._buildRequestOptions(method, path, reqHeaders), (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const buffer = Buffer.concat(chunks);
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            buffer,
          });
        });
        res.on("error", reject);
      });

      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error(`Docker API request timed out after ${timeoutMs}ms: ${method} ${path}`));
      });
      req.on("error", reject);

      if (payload !== null) {
        req.write(payload);
      }
      req.end();
    });
  }

  async requestJson(method, path, options = {}) {
    const { status, buffer, headers } = await this.requestBuffer(method, path, options);
    const text = buffer.toString("utf8");
    if (status < 200 || status >= 300) {
      throw new DockerApiError(extractDockerError(text, status), status);
    }
    if (!text.trim()) {
      return { status, headers, data: null };
    }
    try {
      return { status, headers, data: JSON.parse(text) };
    } catch {
      return { status, headers, data: text };
    }
  }

  requestStream(method, path, { body, headers = {}, timeoutMs = 600_000, onChunk }) {
    return new Promise((resolve, reject) => {
      const payload =
        body === undefined
          ? null
          : Buffer.isBuffer(body)
            ? body
            : Buffer.from(typeof body === "string" ? body : JSON.stringify(body), "utf8");

      const reqHeaders = { ...headers };
      if (payload !== null) {
        if (!reqHeaders["Content-Type"]) {
          reqHeaders["Content-Type"] = "application/json";
        }
        reqHeaders["Content-Length"] = String(payload.length);
      }

      const req = http.request(this._buildRequestOptions(method, path, reqHeaders), (res) => {
        const status = res.statusCode ?? 0;
        if (status < 200 || status >= 300) {
          const errChunks = [];
          res.on("data", (c) => errChunks.push(c));
          res.on("end", () => {
            const msg = extractDockerError(Buffer.concat(errChunks).toString("utf8"), status);
            reject(new DockerApiError(msg, status));
          });
          res.on("error", reject);
          return;
        }

        let settled = false;
        const fail = (err) => {
          if (settled) return;
          settled = true;
          res.destroy();
          reject(err);
        };

        res.on("data", (chunk) => {
          if (settled) return;
          try {
            onChunk?.(chunk);
          } catch (err) {
            fail(err);
          }
        });
        res.on("end", () => {
          if (settled) return;
          settled = true;
          resolve({ status, headers: res.headers });
        });
        res.on("error", fail);
      });

      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error(`Docker API stream timed out after ${timeoutMs}ms: ${method} ${path}`));
      });
      req.on("error", reject);

      if (payload !== null) {
        req.write(payload);
      }
      req.end();
    });
  }

  async ping() {
    const { status } = await this.requestBuffer("GET", "/_ping", { timeoutMs: 5_000 });
    return status === 200;
  }

  async listContainers({ all = true, filters = null } = {}) {
    const params = new URLSearchParams();
    if (all) params.set("all", "1");
    if (filters) params.set("filters", JSON.stringify(filters));
    const { data } = await this.requestJson("GET", `/containers/json?${params.toString()}`);
    return Array.isArray(data) ? data : [];
  }

  async inspectContainer(id) {
    const { data } = await this.requestJson("GET", `/containers/${enc(id)}/json`);
    return data;
  }

  async renameContainer(id, name) {
    await this.requestJson("POST", `/containers/${enc(id)}/rename?name=${enc(name)}`);
  }

  async stopContainer(id, timeoutSec = 15) {
    const { status, buffer } = await this.requestBuffer(
      "POST",
      `/containers/${enc(id)}/stop?t=${Math.max(1, Number(timeoutSec) || 15)}`,
      { timeoutMs: (Math.max(1, Number(timeoutSec) || 15) + 20) * 1000 }
    );
    // 204 stopped, 304 already stopped
    if (status !== 204 && status !== 304) {
      throw new DockerApiError(extractDockerError(buffer.toString("utf8"), status), status);
    }
  }

  async startContainer(id) {
    const { status, buffer } = await this.requestBuffer("POST", `/containers/${enc(id)}/start`, {
      timeoutMs: 30_000,
    });
    // 204 started, 304 already started
    if (status !== 204 && status !== 304) {
      throw new DockerApiError(extractDockerError(buffer.toString("utf8"), status), status);
    }
  }

  async removeContainer(id, { force = false, volumes = false } = {}) {
    const params = new URLSearchParams({
      force: force ? "1" : "0",
      v: volumes ? "1" : "0",
    });
    await this.requestJson("DELETE", `/containers/${enc(id)}?${params.toString()}`);
  }

  async createContainer(name, config) {
    const qs = name ? `?name=${enc(name)}` : "";
    const { data } = await this.requestJson("POST", `/containers/create${qs}`, {
      body: config,
      timeoutMs: 30_000,
    });
    return data;
  }

  async connectNetwork(networkName, containerId, endpointConfig = {}) {
    await this.requestJson("POST", `/networks/${enc(networkName)}/connect`, {
      body: {
        Container: containerId,
        EndpointConfig: endpointConfig,
      },
      timeoutMs: 20_000,
    });
  }

  async pullImage(imageRepo, tag, { registryAuth = null, onProgress, timeoutMs = 600_000 } = {}) {
    const headers = {};
    if (registryAuth) {
      headers["X-Registry-Auth"] = registryAuth;
    }

    let lineBuffer = "";
    let streamError = null;

    await this.requestStream(
      "POST",
      `/images/create?fromImage=${enc(imageRepo)}&tag=${enc(tag)}`,
      {
        headers,
        timeoutMs,
        onChunk: (chunk) => {
          lineBuffer += chunk.toString("utf8");
          let nlIndex;
          while ((nlIndex = lineBuffer.indexOf("\n")) !== -1) {
            const line = lineBuffer.slice(0, nlIndex).trim();
            lineBuffer = lineBuffer.slice(nlIndex + 1);
            if (!line) continue;
            try {
              const evt = JSON.parse(line);
              if (evt.errorDetail?.message || evt.error) {
                streamError = evt.errorDetail?.message || evt.error;
              } else {
                onProgress?.(evt);
              }
            } catch {
              // ignore non-JSON progress fragment
            }
          }
        },
      }
    );

    if (lineBuffer.trim()) {
      try {
        const evt = JSON.parse(lineBuffer.trim());
        if (evt.errorDetail?.message || evt.error) {
          streamError = evt.errorDetail?.message || evt.error;
        } else {
          onProgress?.(evt);
        }
      } catch {
        // ignore trailing fragment
      }
    }

    if (streamError) {
      throw new DockerApiError(String(streamError), 500);
    }
  }

  async inspectImage(imageRef) {
    const { data } = await this.requestJson("GET", `/images/${enc(imageRef)}/json`);
    return data;
  }

  async listImages(reference = null) {
    const params = new URLSearchParams();
    if (reference) {
      params.set("filters", JSON.stringify({ reference: [reference] }));
    }
    const qs = params.toString() ? `?${params.toString()}` : "";
    const { data } = await this.requestJson("GET", `/images/json${qs}`);
    return Array.isArray(data) ? data : [];
  }

  async tagImage(imageIdOrRef, repo, tag) {
    await this.requestJson(
      "POST",
      `/images/${enc(imageIdOrRef)}/tag?repo=${enc(repo)}&tag=${enc(tag)}`
    );
  }

  async removeImage(imageRef, { force = false } = {}) {
    await this.requestJson(
      "DELETE",
      `/images/${enc(imageRef)}?force=${force ? "1" : "0"}`
    );
  }

  async getContainerLogs(id, { tail = 50 } = {}) {
    const { status, buffer } = await this.requestBuffer(
      "GET",
      `/containers/${enc(id)}/logs?stdout=1&stderr=1&tail=${Math.max(1, Number(tail) || 50)}`,
      { timeoutMs: 15_000 }
    );
    if (status < 200 || status >= 300) {
      throw new DockerApiError(extractDockerError(buffer.toString("utf8"), status), status);
    }
    return demuxDockerLogBuffer(buffer);
  }

  async execContainer(id, cmd, { onStdoutChunk, timeoutMs = 300_000 } = {}) {
    const { data: created } = await this.requestJson("POST", `/containers/${enc(id)}/exec`, {
      body: {
        AttachStdin: false,
        AttachStdout: true,
        AttachStderr: true,
        Tty: false,
        Cmd: cmd,
      },
      timeoutMs: 15_000,
    });

    const execId = created?.Id;
    if (!execId) {
      throw new DockerApiError("Docker exec creation did not return an Id", 500);
    }

    const stderrChunks = [];
    let stderrBytes = 0;
    const MAX_STDERR_BYTES = 32 * 1024;

    const demuxer = createDockerStreamDemuxer({
      onStdout: (chunk) => {
        onStdoutChunk?.(chunk);
      },
      onStderr: (chunk) => {
        if (stderrBytes < MAX_STDERR_BYTES) {
          const slice = chunk.subarray(0, MAX_STDERR_BYTES - stderrBytes);
          stderrChunks.push(slice);
          stderrBytes += slice.length;
        }
      },
    });

    await this.requestStream("POST", `/exec/${enc(execId)}/start`, {
      body: { Detach: false, Tty: false },
      timeoutMs,
      onChunk: (chunk) => demuxer.push(chunk),
    });
    demuxer.end();

    const { data: inspect } = await this.requestJson("GET", `/exec/${enc(execId)}/json`, {
      timeoutMs: 15_000,
    });

    return {
      exitCode: typeof inspect?.ExitCode === "number" ? inspect.ExitCode : -1,
      stderr: Buffer.concat(stderrChunks).toString("utf8").trim(),
    };
  }
}
