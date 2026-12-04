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

  if (!email || !email.includes("@")) {
    console.error(
      "FATAL: Empty database detected with ORBIT_BOOTSTRAP_ADMIN=true, but ORBIT_ADMIN_EMAIL is missing or invalid."
    );
    process.exit(1);
  }

  if (!password || password.length < 8) {
    console.error(
      "FATAL: Empty database detected with ORBIT_BOOTSTRAP_ADMIN=true, but ORBIT_ADMIN_PASSWORD is missing or shorter than 8 characters."
    );
    process.exit(1);
  }

  const forbiddenWeak = new Set(["orbit123", "12345678", "password", "admin123", "replace_with_strong_admin_password"]);
  if (forbiddenWeak.has(password.toLowerCase())) {
    console.error(
      "FATAL: ORBIT_ADMIN_PASSWORD cannot use a default or placeholder weak password in production."
    );
    process.exit(1);
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const admin = await prisma.user.create({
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

  console.log(`[Orbit Bootstrap] Initial ADMIN account created: ${admin.email} (${admin.name})`);
}

main()
  .catch((err) => {
    console.error("[Orbit Bootstrap Error]", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
