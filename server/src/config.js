import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const serverRoot = path.resolve(here, '..');
// Le frontend (HTML/CSS/JS) est le dossier parent de server/.
export const frontendRoot = path.resolve(serverRoot, '..');

try {
  process.loadEnvFile(path.join(serverRoot, '.env'));
} catch {
  // Pas de .env : on utilise les variables d'environnement de l'hébergeur.
}

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Variable d'environnement manquante : ${name} (voir server/.env.example)`);
  return value;
}

const env = process.env.NODE_ENV || 'development';

export const config = {
  env,
  isProd: env === 'production',
  port: Number(process.env.PORT || 3000),
  // Production derrière Cloudflare Tunnel : 127.0.0.1 (le site n'est joignable que par le tunnel).
  host: process.env.HOST || undefined,
  trustProxy: process.env.TRUST_PROXY === 'true',
  jwtSecret: process.env.JWT_SECRET || '',
  mfaEncryptionKey: process.env.MFA_ENCRYPTION_KEY || process.env.JWT_SECRET || '',
  sessionDays: Number(process.env.SESSION_DAYS || 7),
  storageDir: path.resolve(serverRoot, process.env.STORAGE_DIR || 'storage'),
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB || 50),
  // Les RAW (NEF, CR2, CR3, ARW…) pèsent plus lourd : limite à part, le serveur n'en garde
  // de toute façon que le JPEG extrait par l'appareil.
  maxRawUploadMb: Number(process.env.MAX_RAW_UPLOAD_MB || 100),
  previewWidth: Number(process.env.PREVIEW_WIDTH || 1600),
  // Adresse publique du site, utilisée dans les liens des e-mails et des factures.
  // Par défaut : domaine officiel KentraPix (jamais localhost dans les e-mails ni liens envoyés aux clients).
  appUrl: (process.env.APP_URL && !process.env.APP_URL.includes('localhost') && !process.env.APP_URL.includes('127.0.0.1')
    ? process.env.APP_URL
    : 'https://kentrapix.com').replace(/\/$/, ''),
  // Autres sites autorisés à appeler l'API (CORS), séparés par des virgules. Vide = seulement ce site.
  corsOrigins: (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean),
  mail: {
    resendKey: process.env.RESEND_API_KEY || '',
    from: process.env.MAIL_FROM || '',
    replyTo: process.env.MAIL_REPLY_TO || '',
  },
  // Stockage en ligne des photos (Backblaze B2, ou tout service compatible S3 : R2, Oracle…).
  // Vide = photos dans STORAGE_DIR sur ce serveur.
  s3: s3Config(),
  // Photos du portfolio public : gardées dans une branche du dépôt GitHub (ni R2 ni Supabase).
  // Jeton GitHub « fine-grained » avec Contents : lecture et écriture sur ce dépôt.
  github: {
    token: process.env.GITHUB_TOKEN || '',
    repo: process.env.GITHUB_REPO || 'KenleyPhotography/Kentrapix',
    branch: process.env.GITHUB_MEDIA_BRANCH || 'portfolio-media',
    base: process.env.GITHUB_BASE_BRANCH || 'master',
  },
  // true = ne jamais supprimer de fichier photo (copie de test qui partage le bucket de la production).
  keepFiles: process.env.STORAGE_KEEP_FILES === 'true',
};

// Supabase : Project Settings > Database > Connection string > « Session pooler » (IPv4).
export function pgConfig() {
  const url = required('DATABASE_URL').trim();
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  if (config.isProd && !local && process.env.DATABASE_SSL === 'false') throw new Error('La base distante doit utiliser TLS en production.');
  const ssl = process.env.DATABASE_SSL === 'false' || (local && process.env.DATABASE_SSL !== 'true')
    ? false
    : process.env.DATABASE_CA
      // Certificat de Supabase (Database Settings > SSL) : connexion chiffrée ET vérifiée.
      ? { ca: process.env.DATABASE_CA.includes('-----BEGIN CERTIFICATE-----')
        ? process.env.DATABASE_CA.replace(/\\n/g, '\n')
        : fs.readFileSync(path.resolve(serverRoot, process.env.DATABASE_CA), 'utf8'), rejectUnauthorized: true }
      : { rejectUnauthorized: true };
  const connection = new URL(url);
  // pg parses URL options after the explicit SSL object; prevent sslmode from discarding our CA.
  for (const key of ['ssl', 'sslmode', 'sslrootcert', 'sslcert', 'sslkey']) connection.searchParams.delete(key);
  return { connectionString: connection.toString(), ssl, label: connection.host };
}

function s3Config() {
  const endpoint = (process.env.B2_ENDPOINT || process.env.S3_ENDPOINT || '').trim().replace(/\/$/, '');
  const bucket = (process.env.B2_BUCKET || process.env.S3_BUCKET || '').trim();
  const keyId = (process.env.B2_KEY_ID || process.env.S3_KEY_ID || '').trim();
  const secret = (process.env.B2_APPLICATION_KEY || process.env.S3_SECRET || '').trim();
  if (!endpoint || !bucket || !keyId || !secret) return null;
  const url = endpoint.startsWith('http') ? endpoint : `https://${endpoint}`;
  // s3.us-east-005.backblazeb2.com -> us-east-005
  const region = process.env.S3_REGION || new URL(url).hostname.match(/^s3\.([^.]+)\./)?.[1] || 'auto';
  return { endpoint: url, origin: new URL(url).origin, bucket, keyId, secret, region };
}

// Appelé au démarrage du serveur web (pas par les scripts de base de données).
export function assertServerConfig() {
  if (config.mfaEncryptionKey.length < 32) throw new Error('MFA_ENCRYPTION_KEY doit contenir au moins 32 caractères aléatoires.');
  if (config.jwtSecret.length < 32) {
    throw new Error('JWT_SECRET doit contenir au moins 32 caractères aléatoires (voir server/.env.example).');
  }
}
