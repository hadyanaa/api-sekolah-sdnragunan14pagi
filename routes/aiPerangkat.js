const express = require('express');
const { PrismaClient } = require('@prisma/client');
const authFlexible = require('../middleware/authFlexible');
const { getGeminiConfig, generatePerangkatAjar } = require('../services/geminiAiService');

const router = express.Router();
const prisma = new PrismaClient();

const VALID_JENIS_DOKUMEN = ['KKTP', 'MODUL_AJAR', 'ATP_PROTA', 'KISI_SOAL', 'LKPD'];

function getTodayWibString() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
}

function getUserKey(req) {
  return req.isAdmin ? 'admin' : `guru_${req.guru.id}`;
}

function getDailyLimit() {
  const n = parseInt(process.env.AI_DAILY_LIMIT_PER_USER || '25', 10);
  return isNaN(n) || n < 1 ? 25 : n;
}

// ==========================================
// 1. GET /api/ai/status (Cek kesiapan Gemini API Key & sisa kuota hari ini)
// ==========================================
router.get('/status', authFlexible, async (req, res) => {
  try {
    const cfg = getGeminiConfig();
    const dailyLimit = getDailyLimit();
    const tanggal = getTodayWibString();
    const userKey = getUserKey(req);

    const quotaRow = await prisma.kuotaAiHarian.findUnique({
      where: { userKey_tanggal: { userKey, tanggal } }
    });
    const usedToday = quotaRow?.jumlahPakai || 0;

    return res.status(200).json({
      success: true,
      data: {
        server_key_configured: cfg.serverKeyConfigured,
        models: cfg.models,
        daily_limit: dailyLimit,
        used_today: usedToday,
        remaining_today: Math.max(0, dailyLimit - usedToday),
        tanggal
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// ==========================================
// 2. POST /api/ai/generate (Proxy Gemini API dengan pembatasan kuota & fallback model)
// ==========================================
router.post('/generate', authFlexible, async (req, res) => {
  try {
    const { jenis_dokumen, input = {}, custom_api_key } = req.body;
    const jenis = String(jenis_dokumen || '').trim().toUpperCase();

    if (!VALID_JENIS_DOKUMEN.includes(jenis)) {
      return res.status(400).json({
        success: false,
        message: 'Jenis dokumen AI tidak valid.'
      });
    }

    const dailyLimit = getDailyLimit();
    const tanggal = getTodayWibString();
    const userKey = getUserKey(req);
    const usingCustomKey = Boolean(custom_api_key && String(custom_api_key).trim());

    let usedToday = 0;
    if (!usingCustomKey) {
      const quotaRow = await prisma.kuotaAiHarian.findUnique({
        where: { userKey_tanggal: { userKey, tanggal } }
      });
      usedToday = quotaRow?.jumlahPakai || 0;
      if (usedToday >= dailyLimit) {
        return res.status(429).json({
          success: false,
          message: `Kuota penggunaan AI sekolah Anda hari ini (${dailyLimit}x) sudah habis. Gunakan Pustaka Sekolah untuk meniru dokumen yang sudah ada atau masukkan API Key Gemini pribadi (opsional).`
        });
      }
    }

    const { result, model } = await generatePerangkatAjar({
      jenisDokumen: jenis,
      input,
      customApiKey: custom_api_key
    });

    if (!usingCustomKey) {
      const updated = await prisma.kuotaAiHarian.upsert({
        where: { userKey_tanggal: { userKey, tanggal } },
        update: { jumlahPakai: { increment: 1 } },
        create: { userKey, tanggal, jumlahPakai: 1 }
      });
      usedToday = updated.jumlahPakai;
    }

    return res.status(200).json({
      success: true,
      model,
      data: result,
      quota: {
        daily_limit: dailyLimit,
        used_today: usedToday,
        remaining_today: Math.max(0, dailyLimit - usedToday),
        using_custom_key: usingCustomKey
      }
    });
  } catch (error) {
    const status = error.status === 429 ? 429 : error.status === 400 ? 400 : 500;
    return res.status(status).json({
      success: false,
      message: error.message || 'Gagal memanggil Gemini API.'
    });
  }
});

// ==========================================
// 3. Pustaka & Riwayat Perangkat Ajar Sekolah (Simpan / Clone tanpa panggil AI lagi)
// ==========================================
router.get('/pustaka', authFlexible, async (req, res) => {
  try {
    const scope = String(req.query.scope || 'all').toLowerCase(); // mine | shared | all
    const jenis = req.query.jenis ? String(req.query.jenis).toUpperCase() : null;
    const q = String(req.query.q || '').trim();

    const where = {};
    if (jenis && VALID_JENIS_DOKUMEN.includes(jenis)) {
      where.jenisDokumen = jenis;
    }

    if (scope === 'mine') {
      where.guruId = req.isAdmin ? null : req.guru.id;
    } else if (scope === 'shared') {
      where.isShared = true;
    } else if (!req.isAdmin) {
      where.OR = [{ isShared: true }, { guruId: req.guru.id }];
    }

    if (q) {
      where.AND = [
        ...(where.AND || []),
        {
          OR: [
            { judul: { contains: q, mode: 'insensitive' } },
            { mataPelajaran: { contains: q, mode: 'insensitive' } },
            { faseKelas: { contains: q, mode: 'insensitive' } }
          ]
        }
      ];
    }

    const rows = await prisma.dokumenAjarAI.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      take: 60
    });

    return res.status(200).json({
      success: true,
      data: rows.map((r) => ({
        id: r.id,
        guru_id: r.guruId,
        pembuat_nama: r.pembuatNama,
        jenis_dokumen: r.jenisDokumen,
        mata_pelajaran: r.mataPelajaran,
        fase_kelas: r.faseKelas,
        tahun_ajaran: r.tahunAjaran,
        judul: r.judul,
        konten_json: r.kontenJson,
        is_shared: r.isShared,
        arsip_id: r.arsipId,
        created_at: r.createdAt,
        updated_at: r.updatedAt
      }))
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/pustaka', authFlexible, async (req, res) => {
  try {
    const {
      jenis_dokumen,
      mata_pelajaran,
      fase_kelas,
      tahun_ajaran,
      judul,
      konten_json,
      is_shared = true,
      arsip_id = null
    } = req.body;

    const jenis = String(jenis_dokumen || '').trim().toUpperCase();
    if (!VALID_JENIS_DOKUMEN.includes(jenis)) {
      return res.status(400).json({ success: false, message: 'Jenis dokumen tidak valid.' });
    }
    if (!judul || !String(judul).trim() || !konten_json) {
      return res.status(400).json({
        success: false,
        message: 'Judul dan isi dokumen wajib diisi sebelum menyimpan.'
      });
    }

    const created = await prisma.dokumenAjarAI.create({
      data: {
        guruId: req.isAdmin ? null : req.guru.id,
        pembuatNama: req.isAdmin ? 'Administrator Sekolah' : req.guru.nama_guru,
        jenisDokumen: jenis,
        mataPelajaran: String(mata_pelajaran || '-').trim(),
        faseKelas: String(fase_kelas || '-').trim(),
        tahunAjaran: String(tahun_ajaran || '-').trim(),
        judul: String(judul).trim().slice(0, 200),
        kontenJson: konten_json,
        isShared: Boolean(is_shared),
        arsipId: arsip_id ? parseInt(arsip_id, 10) : null
      }
    });

    return res.status(201).json({
      success: true,
      message: 'Dokumen berhasil disimpan ke Pustaka Sekolah.',
      data: {
        id: created.id,
        judul: created.judul,
        updated_at: created.updatedAt
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.put('/pustaka/:id', authFlexible, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ success: false, message: 'ID dokumen tidak valid' });

    const existing = await prisma.dokumenAjarAI.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Dokumen tidak ditemukan.' });
    }
    if (!req.isAdmin && existing.guruId !== req.guru.id) {
      return res.status(403).json({
        success: false,
        message: 'Hanya pembuat atau Admin yang dapat memperbarui dokumen ini. Gunakan Muat & Simpan Baru bila ingin memodifikasi untuk kelas Anda.'
      });
    }

    const { judul, mata_pelajaran, fase_kelas, tahun_ajaran, konten_json, is_shared } = req.body;
    const updateData = {};
    if (judul !== undefined) updateData.judul = String(judul).trim().slice(0, 200);
    if (mata_pelajaran !== undefined) updateData.mataPelajaran = String(mata_pelajaran).trim();
    if (fase_kelas !== undefined) updateData.faseKelas = String(fase_kelas).trim();
    if (tahun_ajaran !== undefined) updateData.tahunAjaran = String(tahun_ajaran).trim();
    if (konten_json !== undefined) updateData.kontenJson = konten_json;
    if (is_shared !== undefined) updateData.isShared = Boolean(is_shared);

    const updated = await prisma.dokumenAjarAI.update({
      where: { id },
      data: updateData
    });

    return res.status(200).json({
      success: true,
      message: 'Dokumen di Pustaka Sekolah berhasil diperbarui.',
      data: { id: updated.id, updated_at: updated.updatedAt }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.delete('/pustaka/:id', authFlexible, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ success: false, message: 'ID dokumen tidak valid' });

    const existing = await prisma.dokumenAjarAI.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Dokumen tidak ditemukan.' });
    }
    if (!req.isAdmin && existing.guruId !== req.guru.id) {
      return res.status(403).json({
        success: false,
        message: 'Akses ditolak: Anda tidak berhak menghapus dokumen milik guru lain.'
      });
    }

    await prisma.dokumenAjarAI.delete({ where: { id } });
    return res.status(200).json({
      success: true,
      message: 'Dokumen berhasil dihapus dari Pustaka Sekolah.'
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
