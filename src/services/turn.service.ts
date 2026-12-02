import { createHmac } from 'node:crypto';
import { env } from '@config/environment';

class TurnService {
  generateCredentials(userId: string) {
    const expiration = Math.floor(Date.now() / 1000) + env.TURN_TTL;

    // Coturn REST API username format: timestamp:identifier
    const username = `${expiration}:${userId}`;

    // Generate HMAC-SHA1 using the shared TURN secret
    const credential = createHmac('sha1', env.TURN_SECRET).update(username).digest('base64');

    const turnAddress = `${env.TURN_HOST}:${env.TURN_PORT}`;
    const turnUrls = [`turn:${turnAddress}?transport=udp`, `turn:${turnAddress}?transport=tcp`];

    if (env.TURN_TLS_PORT !== undefined) {
      turnUrls.push(`turns:${env.TURN_HOST}:${env.TURN_TLS_PORT}?transport=tcp`);
    }

    return {
      iceServers: [
        { urls: `stun:${turnAddress}` },
        ...turnUrls.map((urls) => ({ urls, username, credential })),
      ],
      ttl: env.TURN_TTL,
    };
  }
}

export const turnService = new TurnService();
