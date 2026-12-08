export type UserRole = "ADMIN" | "MEMBER" | "VIEWER";
export type Scope = "read" | "write" | "admin";
export type ActorType = "HUMAN" | "AGENT";

export interface ActorContext {
  userId: string;
  email: string;
  name: string;
  title: string;
  avatarColor: string;
  avatarUrl?: string | null;
  role: UserRole;
  dailyCapacityHours: number;
  actorType: ActorType;
  sessionId?: string;
  expiresAtMs?: number | null;
  tokenId?: string;
  tokenName?: string;
  scopes: Scope[];
  onlyAssignedToSelf: boolean;
  allowedProjectIds: string[] | null; // null = unrestricted (all projects)
}

export class AppError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 400, code = "BAD_REQUEST") {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
  }
}

export class PermissionError extends AppError {
  constructor(message: string, status: 401 | 403 = 403, code = "FORBIDDEN") {
    super(message, status, code);
    this.name = "PermissionError";
  }
}

export class RateLimitError extends AppError {
  retryAfterSec: number;

  constructor(message: string, retryAfterSec: number) {
    super(message, 429, "RATE_LIMITED");
    this.name = "RateLimitError";
    this.retryAfterSec = Math.max(1, retryAfterSec);
  }
}
