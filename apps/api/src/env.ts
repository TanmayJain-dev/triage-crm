export interface HyperdriveBinding {
  connectionString: string;
}

export interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  HYPERDRIVE?: HyperdriveBinding;
  DATABASE_URL?: string;
  ASSETS?: AssetsBinding;
  RP_ID: string;
  RP_NAME: string;
  EXPECTED_ORIGIN: string;
  ALLOWED_ORIGIN?: string;
  APP_ENV: 'development' | 'production' | string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_ALLOWED_USER_ID?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  GMAIL_WEBHOOK_SECRET?: string;
  ENCRYPTION_KEY_V1?: string;
  OWNER_PASSWORD?: string;
  BOOTSTRAP_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_DRIVE_REDIRECT_URI?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
}
