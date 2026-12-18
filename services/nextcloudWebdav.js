const http = require('http');
const https = require('https');
const path = require('path');

/**
 * Mengambil konfigurasi Nextcloud WebDAV dari environment variables.
 */
function getNextcloudConfig() {
  const baseUrl = (process.env.NEXTCLOUD_URL || '').trim().replace(/\/+$/, '');
  const hostHeader = (process.env.NEXTCLOUD_HOST_HEADER || '').trim();
  const user = (process.env.NEXTCLOUD_USER || '').trim();
  const password = process.env.NEXTCLOUD_PASSWORD || '';

  return {
    baseUrl,
    hostHeader,
    user,
    password,
    configured: Boolean(baseUrl && user && password)
  };
}

/**
 * Membersihkan segmen nama folder/file agar aman di WebDAV Nextcloud.
 */
function sanitizeSegment(str, fallback = 'item') {
  const cleaned = String(str || '')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\.\.+/g, '.')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, 120) || fallback;
}

function buildDavUrl(config, segments) {
  const encodedUser = encodeURIComponent(config.user);
  const encodedSegments = segments.map((s) => encodeURIComponent(s));
  return `${config.baseUrl}/remote.php/dav/files/${encodedUser}/${encodedSegments.join('/')}`;
}

/**
 * Melakukan request HTTP/HTTPS ke Nextcloud WebDAV.
 * Memakai modul http/https bawaan Node agar header `Host` kustom diteruskan
 * persis (tidak diblokir aturan Forbidden Header seperti fetch/undici).
 */
function davRequest({ method, url, headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const transport = parsed.protocol === 'https:' ? https : http;
    const req = transport.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            buffer: Buffer.concat(chunks)
          });
        });
      }
    );

    req.on('error', reject);
    req.setTimeout(30000, () => {
      req.destroy(new Error('Koneksi ke server Nextcloud timeout (30 detik)'));
    });

    if (body) req.write(body);
    req.end();
  });
}

function createAuthHeaders(config, extra = {}) {
  const token = Buffer.from(`${config.user}:${config.password}`).toString('base64');
  const headers = {
    Authorization: `Basic ${token}`,
    ...extra
  };
  if (config.hostHeader) {
    headers.Host = config.hostHeader;
  }
  return headers;
}

/**
 * Memastikan hierarki folder di Nextcloud tersedia (MKCOL bertahap).
 */
async function ensureFolderHierarchy(config, folderSegments) {
  const cleanSegments = folderSegments.map((seg) => sanitizeSegment(seg, 'Folder'));
  for (let i = 1; i <= cleanSegments.length; i++) {
    const prefix = cleanSegments.slice(0, i);
    const url = `${buildDavUrl(config, prefix)}/`;
    const res = await davRequest({
      method: 'MKCOL',
      url,
      headers: createAuthHeaders(config)
    });
    // 201 = dibuat baru, 405 = folder sudah ada, 301/200 = ok
    if (![200, 201, 204, 301, 405].includes(res.status)) {
      throw new Error(`Nextcloud MKCOL gagal (${res.status}) untuk folder ${prefix.join('/')}`);
    }
  }
  return cleanSegments;
}

/**
 * Mengunggah buffer file ke folder tujuan di Nextcloud via WebDAV PUT.
 */
async function uploadFileBuffer({ folderSegments, fileName, buffer, contentType }) {
  const config = getNextcloudConfig();
  if (!config.configured) {
    throw new Error('Konfigurasi Nextcloud belum lengkap pada .env server.');
  }

  const cleanFolders = await ensureFolderHierarchy(config, folderSegments);
  const ext = path.extname(fileName || '').toLowerCase();
  const baseName = sanitizeSegment(path.basename(fileName || 'dokumen', ext), 'dokumen');
  const finalFileName = `${baseName}${ext}`;
  const fullSegments = [...cleanFolders, finalFileName];
  const url = buildDavUrl(config, fullSegments);

  const res = await davRequest({
    method: 'PUT',
    url,
    headers: createAuthHeaders(config, {
      'Content-Type': contentType || 'application/octet-stream',
      'Content-Length': buffer.length
    }),
    body: buffer
  });

  if (![200, 201, 204].includes(res.status)) {
    throw new Error(`Gagal mengunggah ke Nextcloud (HTTP ${res.status})`);
  }

  return `/${fullSegments.join('/')}`;
}

/**
 * Mengunduh file dari Nextcloud WebDAV berdasarkan path tersimpan.
 */
async function downloadFileBuffer(nextcloudPath) {
  const config = getNextcloudConfig();
  if (!config.configured) {
    throw new Error('Konfigurasi Nextcloud belum lengkap pada .env server.');
  }

  const segments = String(nextcloudPath || '')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0) {
    throw new Error('Path file Nextcloud tidak valid.');
  }

  const url = buildDavUrl(config, segments);
  const res = await davRequest({
    method: 'GET',
    url,
    headers: createAuthHeaders(config)
  });

  if (res.status === 404) {
    return null;
  }
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Gagal mengambil file dari Nextcloud (HTTP ${res.status})`);
  }

  return {
    buffer: res.buffer,
    contentType: res.headers['content-type'] || 'application/octet-stream'
  };
}

/**
 * Menghapus file di Nextcloud WebDAV (abaikan bila sudah 404).
 */
async function deleteFileIfExists(nextcloudPath) {
  const config = getNextcloudConfig();
  if (!config.configured || !nextcloudPath) return;

  const segments = String(nextcloudPath)
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0) return;

  const url = buildDavUrl(config, segments);
  const res = await davRequest({
    method: 'DELETE',
    url,
    headers: createAuthHeaders(config)
  });

  if (![200, 202, 204, 404].includes(res.status)) {
    throw new Error(`Gagal menghapus file dari Nextcloud (HTTP ${res.status})`);
  }
}

module.exports = {
  getNextcloudConfig,
  sanitizeSegment,
  uploadFileBuffer,
  downloadFileBuffer,
  deleteFileIfExists
};
