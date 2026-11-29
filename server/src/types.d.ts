import type { JobRole, Role } from '../../shared/src/enums';
import type { Scope } from './authz/scope';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  clientId: string | null;
  avatar: string | null;
  locale: string;
  jobRole: JobRole | null;
  jobRoles: JobRole[];
  sessionId: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      scope?: Scope;
    }
  }
}

export {};
