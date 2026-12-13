import type * as z from "zod";
import type { authUserSchema } from "./auth-schemas.js";

export type AuthUser = z.infer<typeof authUserSchema>;
