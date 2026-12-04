export type UserRole = "ADMIN" | "MEMBER" | "VIEWER";
export type Scope = "read" | "write" | "admin";
export type ActorType = "HUMAN" | "AGENT";

export interface ActorContext {
  userId: string;
  email: string;
  name: string;
  title: string;
  avatarColor: string;
  role: UserRole;
  dailyCapacityHours: number;
  actorType: ActorType;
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
