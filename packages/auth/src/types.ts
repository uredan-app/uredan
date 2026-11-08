export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  emailVerified: boolean;
}

export interface AuthSession {
  user: AuthUser;
  session: {
    id: string;
    expiresAt: Date | null;
    createdAt?: Date | null;
  };
}

export interface AuthSessionProvider {
  getSession(): Promise<AuthSession | null>;
}

export interface AuthUserDeletionProvider {
  deleteCurrentUser(): Promise<void>;
}

export class AuthenticationRequiredError extends Error {
  constructor() {
    super("Authentication is required.");
    this.name = "AuthenticationRequiredError";
  }
}

export class AuthConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthConfigurationError";
  }
}
