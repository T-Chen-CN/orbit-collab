import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const existingUsers = await prisma.user.count();
  if (existingUsers > 0) {
    console.log(`[Orbit Bootstrap] Database already has ${existingUsers} user(s); skipping admin bootstrap.`);
    return;
  }

  const email = (process.env.ORBIT_ADMIN_EMAIL || "").trim().toLowerCase();
  const password = process.env.ORBIT_ADMIN_PASSWORD || "";
  const name = (process.env.ORBIT_ADMIN_NAME || "系统管理员").trim() || "系统管理员";

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error(
      "FATAL: Empty database detected with ORBIT_BOOTSTRAP_ADMIN=true, but ORBIT_ADMIN_EMAIL is missing or invalid."
    );
    process.exit(1);
  }

  if (!password || password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
    console.error(
      "FATAL: Empty database detected with ORBIT_BOOTSTRAP_ADMIN=true, but ORBIT_ADMIN_PASSWORD must be 8..72 UTF-8 bytes."
    );
    process.exit(1);
  }

  const forbiddenWeak = new Set([
    "orbit123",
    "12345678",
    "123456789",
    "1234567890",
    "password",
    "password123",
    "admin123",
    "admin123456",
    "qwerty123",
    "replace_with_strong_admin_password",
  ]);
  if (forbiddenWeak.has(password.toLowerCase())) {
    console.error(
      "FATAL: ORBIT_ADMIN_PASSWORD cannot use a default or placeholder weak password in production."
    );
    process.exit(1);
  }

  const passwordHash = await bcrypt.hash(password, 12);
  try {
    const admin = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7465737401)`;
      const countInsideLock = await tx.user.count();
      if (countInsideLock > 0) return null;
      return tx.user.create({
        data: {
          email,
          name,
          title: "系统管理员",
          avatarColor: "#6366f1",
          passwordHash,
          role: "ADMIN",
          dailyCapacityHours: 8,
        },
      });
    });

    if (!admin) {
      console.log("[Orbit Bootstrap] Another instance already initialized the database; skipping.");
      return;
    }

    console.log(`[Orbit Bootstrap] Initial ADMIN account created: ${admin.email} (${admin.name})`);
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "P2002") {
      console.log("[Orbit Bootstrap] Admin account already exists; skipping.");
      return;
    }
    throw err;
  }
}

main()
  .catch((err) => {
    console.error("[Orbit Bootstrap Error]", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
