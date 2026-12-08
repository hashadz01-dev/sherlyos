/**
 * Shared Winston logger for the attendance bridge.
 * Console output for live watching, plus files for the audit trail.
 * Levels: error (DB or API failures), warn (device timeouts, format drift),
 * info (each sync and cycle), debug (request metadata). Secrets are never logged.
 */
import fs from 'node:fs';
import path from 'node:path';
import winston from 'winston';

// Create the log folder up front so file transports never fail on first write
const logDir = process.env.LOG_DIR ?? 'logs';
fs.mkdirSync(logDir, { recursive: true });

/**
 * Single logger instance imported by every module, so output is consistent.
 * Structured fields go after the message as JSON.
 */
export const logger = winston.createLogger({
  level: process.env.LOG_LEVEL ?? 'info',
  format: winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    winston.format.errors({ stack: true }),
    winston.format.printf(({ timestamp, level, message, ...meta }) => {
      // Object.keys skips Winston's symbol fields, so only our metadata prints
      const extra = Object.keys(meta).length > 0 ? ` ${JSON.stringify(meta)}` : '';
      return `${timestamp} [${level}] ${message}${extra}`;
    })
  ),
  transports: [
    new winston.transports.Console(),
    new winston.transports.File({ filename: path.join(logDir, 'combined.log') }),
    new winston.transports.File({ filename: path.join(logDir, 'error.log'), level: 'error' }),
  ],
});
