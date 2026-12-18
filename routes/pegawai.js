const express = require('express');
const { PrismaClient } = require('@prisma/client');
const authFlexible = require('../middleware/authFlexible');

const router = express.Router();
const prisma = new PrismaClient();

const VALID_STATUS_KEPEGAWAIAN = ['PNS', 'PPPK', 'KKI', 'HONORER'];

const cleanOptStr = (val) => {
  if (val === undefined) return undefined;
  if (val === null) return null;
  const s = String(val).trim();
  return s || null;
};

async function getOrCreatePengaturan() {
  return prisma.pengaturanPortalPegawai.upsert({
    where: { id: 1 },
    update: {},
    create: {
      id: 1,
      namaSekolah: 'SDN Ragunan 14 Pagi',
      kotaTitimangsa: 'Jakarta',
      namaKepsek: '',
      nipKepsek: ''
    }
  });
}

// ==========================================
// 1. GET /api/pegawai/profil
// Profil lengkap pegawai aktif + pengaturan pengesahan sekolah default
// ==========================================
router.get('/profil', authFlexible, async (req, res) => {
  try {
    const pengaturan = await getOrCreatePengaturan();

    if (req.isAdmin) {
      return res.status(200).json({
        success: true,
        data: {
          id: 0,
          username: req.user.username || 'admin',
          nama_guru: 'Administrator Sekolah',
          role: 'ADMIN',
          status_kepegawaian: null,
          ttd_data: null,
          pengaturan_sekolah: {
            nama_sekolah: pengaturan.namaSekolah,
            kota_titimangsa: pengaturan.kotaTitimangsa,
            nama_kepsek: pengaturan.namaKepsek,
            nip_kepsek: pengaturan.nipKepsek,
            ttd_kepsek_data: pengaturan.ttdKepsekData || null,
            stempel_data: pengaturan.stempelData || null
          }
        }
      });
    }

    const guru = await prisma.guru.findUnique({
      where: { id: req.guru.id },
      include: {
        kelas: { select: { id: true, namaKelas: true } },
        kelasMapel: {
          include: { kelas: { select: { id: true, namaKelas: true } } }
        }
      }
    });

    if (!guru) {
      return res.status(404).json({ success: false, message: 'Data pegawai tidak ditemukan' });
    }

    return res.status(200).json({
      success: true,
      data: {
        id: guru.id,
        username: guru.username,
        nama_guru: guru.namaGuru,
        nip_nikki: guru.nipNikki || null,
        nuptk: guru.nuptk || null,
        nrg: guru.nrg || null,
        golongan_ruang: guru.golonganRuang || null,
        jabatan: guru.jabatan || null,
        tingkat_pendidikan: guru.tingkatPendidikan || null,
        jurusan: guru.jurusan || null,
        jenis_kelamin: guru.jenisKelamin || null,
        tempat_lahir: guru.tempatLahir || null,
        tanggal_lahir: guru.tanggalLahir
          ? new Date(guru.tanggalLahir).toISOString().split('T')[0]
          : null,
        alamat: guru.alamat || null,
        status: guru.status,
        status_kepegawaian: guru.statusKepegawaian || null,
        ttd_data: guru.ttdData || null,
        role: guru.role,
        nama_kelas: guru.kelas ? guru.kelas.namaKelas : null,
        kelas_mapel: (guru.kelasMapel || []).map((km) => km.kelas.namaKelas),
        pengaturan_sekolah: {
          nama_sekolah: pengaturan.namaSekolah,
          kota_titimangsa: pengaturan.kotaTitimangsa,
          nama_kepsek: pengaturan.namaKepsek,
          nip_kepsek: pengaturan.nipKepsek,
          ttd_kepsek_data: pengaturan.ttdKepsekData || null,
          stempel_data: pengaturan.stempelData || null
        }
      }
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Gagal memuat profil pegawai: ' + error.message
    });
  }
});

// ==========================================
// 2. PUT /api/pegawai/profil
// Pegawai memperbarui status kepegawaian, biodata, atau TTD digital sendiri
// ==========================================
router.put('/profil', authFlexible, async (req, res) => {
  try {
    if (req.isAdmin && !req.body.guru_id) {
      return res.status(400).json({
        success: false,
        message: 'Akun Admin utama mengelola biodata pegawai melalui menu Data Pegawai.'
      });
    }

    const targetId = req.isAdmin ? parseInt(req.body.guru_id, 10) : req.guru.id;
    if (!targetId) {
      return res.status(400).json({ success: false, message: 'ID pegawai tidak valid' });
    }

    const {
      nama_guru,
      nip_nikki,
      nuptk,
      nrg,
      golongan_ruang,
      jabatan,
      tingkat_pendidikan,
      jurusan,
      alamat,
      status_kepegawaian,
      ttd_data
    } = req.body;

    const updateData = {};
    if (nama_guru && String(nama_guru).trim()) {
      updateData.namaGuru = String(nama_guru).trim();
    }
    if (nip_nikki !== undefined) updateData.nipNikki = cleanOptStr(nip_nikki);
    if (nuptk !== undefined) updateData.nuptk = cleanOptStr(nuptk);
    if (nrg !== undefined) updateData.nrg = cleanOptStr(nrg);
    if (golongan_ruang !== undefined) updateData.golonganRuang = cleanOptStr(golongan_ruang);
    if (jabatan !== undefined) updateData.jabatan = cleanOptStr(jabatan);
    if (tingkat_pendidikan !== undefined) {
      updateData.tingkatPendidikan = cleanOptStr(tingkat_pendidikan);
    }
    if (jurusan !== undefined) updateData.jurusan = cleanOptStr(jurusan);
    if (alamat !== undefined) updateData.alamat = cleanOptStr(alamat);

    if (status_kepegawaian !== undefined) {
      if (!status_kepegawaian) {
        updateData.statusKepegawaian = null;
      } else {
        const norm = String(status_kepegawaian).trim().toUpperCase();
        if (!VALID_STATUS_KEPEGAWAIAN.includes(norm)) {
          return res.status(400).json({
            success: false,
            message: 'Status kepegawaian harus PNS, PPPK, KKI, atau HONORER'
          });
        }
        updateData.statusKepegawaian = norm;
      }
    }

    if (ttd_data !== undefined) {
      if (ttd_data && String(ttd_data).length > 2 * 1024 * 1024) {
        return res.status(400).json({
          success: false,
          message: 'Ukuran gambar tanda tangan terlalu besar (maks. 2 MB).'
        });
      }
      updateData.ttdData = ttd_data ? String(ttd_data) : null;
    }

    const updated = await prisma.guru.update({
      where: { id: targetId },
      data: updateData,
      select: {
        id: true,
        namaGuru: true,
        nipNikki: true,
        statusKepegawaian: true,
        jabatan: true,
        ttdData: true
      }
    });

    return res.status(200).json({
      success: true,
      message: 'Profil pegawai berhasil disimpan.',
      data: {
        id: updated.id,
        nama_guru: updated.namaGuru,
        nip_nikki: updated.nipNikki || null,
        status_kepegawaian: updated.statusKepegawaian || null,
        jabatan: updated.jabatan || null,
        ttd_data: updated.ttdData || null
      }
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Gagal menyimpan profil pegawai: ' + error.message
    });
  }
});

// ==========================================
// 3. GET & PUT /api/pegawai/pengaturan-sekolah
// Data default Kepala Sekolah & Stempel untuk KKTP / Modul Ajar
// ==========================================
router.get('/pengaturan-sekolah', authFlexible, async (req, res) => {
  try {
    const p = await getOrCreatePengaturan();
    return res.status(200).json({
      success: true,
      data: {
        nama_sekolah: p.namaSekolah,
        kota_titimangsa: p.kotaTitimangsa,
        nama_kepsek: p.namaKepsek,
        nip_kepsek: p.nipKepsek,
        ttd_kepsek_data: p.ttdKepsekData || null,
        stempel_data: p.stempelData || null
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.put('/pengaturan-sekolah', authFlexible, async (req, res) => {
  try {
    if (!req.isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Hanya Admin yang dapat mengubah data pengesahan Kepala Sekolah & Stempel.'
      });
    }

    const {
      nama_sekolah,
      kota_titimangsa,
      nama_kepsek,
      nip_kepsek,
      ttd_kepsek_data,
      stempel_data
    } = req.body;

    const updateData = {};
    if (nama_sekolah !== undefined) {
      updateData.namaSekolah = String(nama_sekolah || '').trim() || 'SDN Ragunan 14 Pagi';
    }
    if (kota_titimangsa !== undefined) {
      updateData.kotaTitimangsa = String(kota_titimangsa || '').trim() || 'Jakarta';
    }
    if (nama_kepsek !== undefined) updateData.namaKepsek = String(nama_kepsek || '').trim();
    if (nip_kepsek !== undefined) updateData.nipKepsek = String(nip_kepsek || '').trim();
    if (ttd_kepsek_data !== undefined) {
      updateData.ttdKepsekData = ttd_kepsek_data ? String(ttd_kepsek_data) : null;
    }
    if (stempel_data !== undefined) {
      updateData.stempelData = stempel_data ? String(stempel_data) : null;
    }

    const saved = await prisma.pengaturanPortalPegawai.upsert({
      where: { id: 1 },
      update: updateData,
      create: {
        id: 1,
        ...updateData
      }
    });

    return res.status(200).json({
      success: true,
      message: 'Pengaturan pengesahan sekolah berhasil disimpan.',
      data: {
        nama_sekolah: saved.namaSekolah,
        kota_titimangsa: saved.kotaTitimangsa,
        nama_kepsek: saved.namaKepsek,
        nip_kepsek: saved.nipKepsek,
        ttd_kepsek_data: saved.ttdKepsekData || null,
        stempel_data: saved.stempelData || null
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
