const express = require('express');
const multer = require('multer');
const path = require('path');
const { PrismaClient } = require('@prisma/client');
const authFlexible = require('../middleware/authFlexible');
const {
  sanitizeSegment,
  uploadFileBuffer,
  downloadFileBuffer,
  deleteFileIfExists
} = require('../services/nextcloudWebdav');

const router = express.Router();
const prisma = new PrismaClient();

/**
 * Katalog checklist resmi Arsip Pegawai SDN Ragunan 14 Pagi.
 * Sesuai kesepakatan: Identitas Diri tidak mencantumkan Buku Tabungan.
 */
const KATALOG_ARSIP = [
  {
    kode: 'IDENTITAS',
    label: 'Identitas Diri',
    folder: '01_Identitas_Diri',
    items: [
      { kode: 'ktp', nama: 'KTP', wajib: true },
      { kode: 'kk', nama: 'Kartu Keluarga (KK)', wajib: true },
      { kode: 'npwp', nama: 'NPWP', wajib: false },
      { kode: 'bpjs', nama: 'Kartu BPJS Kesehatan / Ketenagakerjaan', wajib: false }
    ]
  },
  {
    kode: 'SK_KEPEGAWAIAN',
    label: 'SK & Kepegawaian',
    folder: '02_SK_Kepegawaian',
    items: [
      { kode: 'sk_pengangkatan', nama: 'SK CPNS / PNS / PPPK / KKI / Honorer', wajib: true },
      { kode: 'sk_pembagian_tugas', nama: 'SK Pembagian Tugas Mengajar', wajib: true },
      { kode: 'kartu_nuptk_karpeg', nama: 'Kartu NUPTK / Karpeg', wajib: false }
    ]
  },
  {
    kode: 'PENDIDIKAN',
    label: 'Pendidikan & Sertifikasi',
    folder: '03_Pendidikan_Sertifikasi',
    items: [
      { kode: 'ijazah_terakhir', nama: 'Ijazah Terakhir', wajib: true },
      { kode: 'transkrip_nilai', nama: 'Transkrip Nilai', wajib: false },
      { kode: 'serdik', nama: 'Sertifikat Pendidik (Serdik)', wajib: false },
      { kode: 'sertifikat_diklat', nama: 'Sertifikat Diklat / Workshop / PMM', wajib: false }
    ]
  },
  {
    kode: 'KINERJA',
    label: 'Penilaian Kinerja',
    folder: '04_Penilaian_Kinerja',
    items: [
      { kode: 'skp_tahunan', nama: 'SKP Tahunan', wajib: true },
      { kode: 'pkg', nama: 'PKG / Penilaian Kinerja Guru', wajib: false }
    ]
  },
  {
    kode: 'PERANGKAT_AJAR',
    label: 'Perangkat Ajar',
    folder: '05_Perangkat_Ajar',
    items: [
      { kode: 'kktp', nama: 'KKTP', wajib: false },
      { kode: 'modul_ajar', nama: 'Modul Ajar / RPP', wajib: false },
      { kode: 'atp_prota', nama: 'ATP / Prota / Promes', wajib: false },
      { kode: 'kisi_soal', nama: 'Kisi-Kisi & Soal', wajib: false },
      { kode: 'lkpd', nama: 'LKPD / Asesmen Lainnya', wajib: false }
    ]
  }
];

const KATEGORI_MAP = Object.fromEntries(KATALOG_ARSIP.map((k) => [k.kode, k]));

const ALLOWED_EXTS = [
  '.pdf', '.jpg', '.jpeg', '.png', '.webp',
  '.doc', '.docx', '.xls', '.xlsx'
];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ALLOWED_EXTS.includes(ext)) {
      cb(null, true);
    } else {
      cb(
        new Error('Format file tidak didukung. Gunakan PDF, JPG, PNG, WEBP, DOC/DOCX, atau XLS/XLSX.'),
        false
      );
    }
  }
});

const uploadSingleSafe = (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      return res.status(400).json({
        success: false,
        message:
          err.code === 'LIMIT_FILE_SIZE'
            ? 'Ukuran file melebihi batas maksimal 15 MB.'
            : err.message
      });
    }
    return next();
  });
};

const formatArsipRow = (row) => ({
  id: row.id,
  guru_id: row.guruId,
  kategori: row.kategori,
  jenis_dokumen: row.jenisDokumen,
  judul: row.judul || null,
  tahun: row.tahun || null,
  nama_file_asli: row.namaFileAsli,
  nextcloud_path: row.nextcloudPath,
  mime_type: row.mimeType,
  file_size: row.fileSize,
  diunggah_oleh_nama: row.diunggahOlehNama || null,
  created_at: row.createdAt,
  updated_at: row.updatedAt
});

// ==========================================
// 1. GET /api/arsip/katalog
// ==========================================
router.get('/katalog', authFlexible, (req, res) => {
  res.status(200).json({
    success: true,
    data: KATALOG_ARSIP
  });
});

// ==========================================
// 2. GET /api/arsip (Daftar berkas milik pegawai login atau guru_id tertentu untuk Admin)
// ==========================================
router.get('/', authFlexible, async (req, res) => {
  try {
    let targetGuruId = null;
    if (req.isAdmin) {
      targetGuruId = req.query.guru_id ? parseInt(req.query.guru_id, 10) : null;
    } else {
      targetGuruId = req.guru.id;
    }

    const where = {};
    if (targetGuruId) where.guruId = targetGuruId;
    if (req.query.kategori) where.kategori = String(req.query.kategori).toUpperCase();

    const rows = await prisma.arsipPegawai.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }]
    });

    return res.status(200).json({
      success: true,
      count: rows.length,
      data: rows.map(formatArsipRow)
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// ==========================================
// 3. GET /api/arsip/monitoring (Matriks Kelengkapan Berkas Pegawai - Admin)
// ==========================================
router.get('/monitoring', authFlexible, async (req, res) => {
  try {
    if (!req.isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Hanya Admin / Kepala Sekolah yang dapat melihat rekap kelengkapan seluruh pegawai.'
      });
    }

    const pegawaiList = await prisma.guru.findMany({
      where: { status: 'AKTIF' },
      select: {
        id: true,
        username: true,
        namaGuru: true,
        nipNikki: true,
        jabatan: true,
        role: true,
        statusKepegawaian: true,
        arsipPegawai: {
          orderBy: { updatedAt: 'desc' }
        }
      },
      orderBy: [{ namaGuru: 'asc' }]
    });

    const formatted = pegawaiList.map((g) => ({
      id: g.id,
      username: g.username,
      nama_guru: g.namaGuru,
      nip_nikki: g.nipNikki || null,
      jabatan: g.jabatan || null,
      role: g.role,
      status_kepegawaian: g.statusKepegawaian || null,
      total_file: g.arsipPegawai.length,
      berkas: g.arsipPegawai.map(formatArsipRow)
    }));

    return res.status(200).json({
      success: true,
      katalog: KATALOG_ARSIP,
      data: formatted
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// ==========================================
// 4. POST /api/arsip/upload (Upload langsung ke Nextcloud WebDAV + simpan metadata DB)
// ==========================================
router.post('/upload', authFlexible, uploadSingleSafe, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'File wajib dipilih untuk diunggah.' });
    }

    const targetGuruId = req.isAdmin
      ? parseInt(req.body.guru_id, 10)
      : req.guru.id;

    if (!targetGuruId || isNaN(targetGuruId)) {
      return res.status(400).json({
        success: false,
        message: 'Pilih nama pegawai terlebih dahulu sebelum mengunggah arsip.'
      });
    }

    const guru = await prisma.guru.findUnique({
      where: { id: targetGuruId },
      select: { id: true, username: true, namaGuru: true, nipNikki: true }
    });
    if (!guru) {
      return res.status(404).json({ success: false, message: 'Data pegawai tidak ditemukan.' });
    }

    const kategoriKey = String(req.body.kategori || 'PERANGKAT_AJAR').trim().toUpperCase();
    const kategoriMeta = KATEGORI_MAP[kategoriKey] || {
      kode: kategoriKey,
      folder: sanitizeSegment(kategoriKey)
    };
    const jenisDokumen = sanitizeSegment(req.body.jenis_dokumen || 'lainnya').toLowerCase();
    const judul = req.body.judul ? String(req.body.judul).trim().slice(0, 150) : null;
    const tahun = req.body.tahun ? String(req.body.tahun).trim().slice(0, 30) : null;

    const ownerFolder = sanitizeSegment(`${guru.username} - ${guru.namaGuru}`);
    const ext = path.extname(req.file.originalname || '').toLowerCase();
    const timestamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const cleanOrigBase = sanitizeSegment(path.basename(req.file.originalname || 'berkas', ext));
    const storedFileName = `${jenisDokumen}_${tahun ? `${sanitizeSegment(tahun)}_` : ''}${timestamp}_${cleanOrigBase}${ext}`;

    const nextcloudPath = await uploadFileBuffer({
      folderSegments: ['Arsip Pegawai', ownerFolder, kategoriMeta.folder],
      fileName: storedFileName,
      buffer: req.file.buffer,
      contentType: req.file.mimetype
    });

    const created = await prisma.arsipPegawai.create({
      data: {
        guruId: guru.id,
        kategori: kategoriMeta.kode,
        jenisDokumen,
        judul,
        tahun,
        namaFileAsli: req.file.originalname,
        nextcloudPath,
        mimeType: req.file.mimetype || 'application/octet-stream',
        fileSize: req.file.size || req.file.buffer.length,
        diunggahOlehId: req.isAdmin ? 0 : req.guru.id,
        diunggahOlehNama: req.isAdmin ? 'Administrator Sekolah' : req.guru.nama_guru
      }
    });

    return res.status(201).json({
      success: true,
      message: `Berkas "${req.file.originalname}" berhasil disimpan ke Arsip Nextcloud.`,
      data: formatArsipRow(created)
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Gagal mengunggah berkas ke Nextcloud: ' + error.message
    });
  }
});

// ==========================================
// 5. GET /api/arsip/:id/file (Preview / Unduh file dari Nextcloud via backend proxy)
// ==========================================
router.get('/:id/file', authFlexible, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ success: false, message: 'ID berkas tidak valid' });

    const row = await prisma.arsipPegawai.findUnique({ where: { id } });
    if (!row) {
      return res.status(404).json({ success: false, message: 'Berkas arsip tidak ditemukan' });
    }

    if (!req.isAdmin && row.guruId !== req.guru.id) {
      return res.status(403).json({
        success: false,
        message: 'Akses ditolak: Anda tidak berhak mengakses berkas pegawai lain.'
      });
    }

    const fileData = await downloadFileBuffer(row.nextcloudPath);
    if (!fileData) {
      return res.status(404).json({
        success: false,
        message: 'File fisik tidak ditemukan di Nextcloud.'
      });
    }

    const isDownload = req.query.download === '1' || req.query.download === 'true';
    const safeFilename = encodeURIComponent(row.namaFileAsli || 'dokumen');
    res.setHeader('Content-Type', row.mimeType || fileData.contentType);
    res.setHeader(
      'Content-Disposition',
      `${isDownload ? 'attachment' : 'inline'}; filename*=UTF-8''${safeFilename}`
    );
    return res.send(fileData.buffer);
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Gagal mengambil berkas dari Nextcloud: ' + error.message
    });
  }
});

// ==========================================
// 6. DELETE /api/arsip/:id
// ==========================================
router.delete('/:id', authFlexible, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ success: false, message: 'ID berkas tidak valid' });

    const row = await prisma.arsipPegawai.findUnique({ where: { id } });
    if (!row) {
      return res.status(404).json({ success: false, message: 'Berkas arsip tidak ditemukan' });
    }

    if (!req.isAdmin && row.guruId !== req.guru.id) {
      return res.status(403).json({
        success: false,
        message: 'Akses ditolak: Anda tidak berhak menghapus berkas pegawai lain.'
      });
    }

    await deleteFileIfExists(row.nextcloudPath);
    await prisma.arsipPegawai.delete({ where: { id } });

    return res.status(200).json({
      success: true,
      message: 'Berkas arsip berhasil dihapus.'
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Gagal menghapus berkas: ' + error.message
    });
  }
});

module.exports = router;
