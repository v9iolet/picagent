export interface AuthUser {
  id: string;
  username: string;
  role: "admin" | "user";
  email: string | null;
  displayName: string | null;
  emailVerified: boolean;
}
