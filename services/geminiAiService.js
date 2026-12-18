const DEFAULT_FREE_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen'
];

function getGeminiConfig(customApiKey) {
  const custom = (customApiKey || '').trim();
  const envKey = (process.env.GEMINI_API_KEY || '').trim();
  const isEnvConfigured = Boolean(envKey && !envKey.includes('ISI_GEMINI_API_KEY'));
  const apiKey = custom || (isEnvConfigured ? envKey : '');

  const preferred = (process.env.GEMINI_MODEL || '').trim();
  const modelList = [...new Set([preferred, ...DEFAULT_FREE_MODELS].filter(Boolean))];

  return {
    apiKey,
    usingCustomKey: Boolean(custom),
    serverKeyConfigured: isEnvConfigured,
    models: modelList
  };
}

/**
 * Mencari model Gemini generateContent yang aktif bila semua nama default mengembalikan 404.
 */
async function discoverFlashModel(apiKey) {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
  );
  if (!res.ok) return null;
  const data = await res.json();
  const candidates = (data.models || []).filter(
    (m) =>
      Array.isArray(m.supportedGenerationMethods) &&
      m.supportedGenerationMethods.includes('generateContent') &&
      /flash|hydrogen/i.test(m.name || '')
  );
  if (candidates.length === 0) return null;
  return String(candidates[0].name).replace(/^models\//, '');
}

async function callGeminiModel({ apiKey, model, systemPrompt, userPrompt }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: systemPrompt }]
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: userPrompt }]
        }
      ],
      generationConfig: {
        temperature: 0.4,
        responseMimeType: 'application/json'
      }
    })
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(payload?.error?.message || `Gemini API HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }

  const text = payload?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (!text.trim()) {
    throw new Error('Respons AI kosong. Silakan coba lagi.');
  }

  const cleanJson = text
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  try {
    return JSON.parse(cleanJson);
  } catch {
    throw new Error('Format JSON dari AI tidak terbaca. Silakan ulangi generate.');
  }
}

/**
 * Membangun system & user prompt sesuai jenis perangkat ajar Kurikulum Merdeka SD.
 * Catatan privasi: jangan mengirim data pribadi sensitif (NIP, NIK, No KK) ke AI.
 */
function buildPrompts(jenisDokumen, input = {}) {
  const systemPrompt =
    'Anda adalah asisten ahli penyusunan perangkat ajar Kurikulum Merdeka jenjang Sekolah Dasar (SD) Indonesia. Selalu gunakan Bahasa Indonesia yang baku, pedagogis, konkret sesuai usia anak SD, dan balas HANYA dengan JSON valid sesuai skema yang diminta tanpa teks tambahan di luar JSON.';

  const contextLines = [
    `Mata Pelajaran: ${input.mataPelajaran || '-'}`,
    `Fase/Kelas/Semester: ${input.faseKelasSemester || '-'}`,
    `Topik/Materi: ${input.topik || '-'}`,
    `Tujuan Pembelajaran (TP): ${input.tujuanPembelajaran || '-'}`,
    `Bentuk Asesmen: ${input.bentukAsesmen || 'Tes Tertulis'}`
  ].join('\n');

  if (jenisDokumen === 'KKTP') {
    const userPrompt = `Susun konten KKTP (Kriteria Ketercapaian Tujuan Pembelajaran) yang spesifik untuk konteks berikut:
${contextLines}
Pendekatan: ${input.pendekatanKKTP || 'Rubrik dan Interval Nilai'}

Kembalikan JSON dengan struktur tepat:
{
  "tujuanPembelajaranDisempurnakan": "1 kalimat TP operasional jika input masih singkat/kasar, atau rapikan input TP yang ada",
  "deskripsiKriteria": [
    { "kriteria": "indikator ketercapaian spesifik 1", "memadaiDefault": true },
    { "kriteria": "indikator ketercapaian spesifik 2", "memadaiDefault": true },
    { "kriteria": "indikator ketercapaian spesifik 3", "memadaiDefault": false }
  ],
  "rubrikItems": [
    {
      "kriteria": "Aspek/kriteria penilaian 1 yang spesifik materi",
      "perluBimbingan": "Deskripsi level 1 (Perlu Bimbingan)",
      "cukup": "Deskripsi level 2 (Cukup)",
      "baik": "Deskripsi level 3 (Baik)",
      "sangatBaik": "Deskripsi level 4 (Sangat Baik)"
    }
  ],
  "catatanTindakLanjut": "Saran konkret kegiatan remedial & pengayaan untuk topik ini (2 kalimat)"
}
Buat 3 sampai 4 baris untuk deskripsiKriteria dan rubrikItems yang benar-benar relevan dengan materi di atas.`;
    return { systemPrompt, userPrompt };
  }

  if (jenisDokumen === 'MODUL_AJAR') {
    const userPrompt = `Susun Modul Ajar Kurikulum Merdeka SD lengkap untuk konteks berikut:
${contextLines}
Alokasi Waktu: ${input.alokasiWaktu || '2 x 35 menit (1 Pertemuan)'}
Model/Metode Pembelajaran: ${input.modelPembelajaran || 'Pembelajaran Mendalam / Problem Based Learning'}

Kembalikan JSON dengan struktur tepat:
{
  "judulModul": "Judul menarik Modul Ajar",
  "alokasiWaktu": "2 x 35 Menit",
  "capaianPembelajaran": "Ringkasan CP relevan untuk fase/kelas ini",
  "tujuanPembelajaran": ["TP 1", "TP 2"],
  "dimensiProfilLulusan": ["Dimensi 1", "Dimensi 2", "Dimensi 3"],
  "pemahamanBermakna": "1-2 kalimat pemahaman bermakna",
  "pertanyaanPemantik": ["Pertanyaan 1", "Pertanyaan 2"],
  "saranaPrasarana": ["Alat/bahan/media 1", "Alat/bahan/media 2"],
  "kegiatanPembelajaran": {
    "pendahuluan": ["Langkah pembuka 1", "Langkah pembuka 2", "Langkah pembuka 3"],
    "inti": ["Langkah inti 1", "Langkah inti 2", "Langkah inti 3", "Langkah inti 4"],
    "penutup": ["Refleksi dan penutup 1", "Langkah penutup 2"]
  },
  "asesmen": {
    "diagnostik": "Deskripsi singkat asesmen awal",
    "formatif": "Deskripsi singkat asesmen proses",
    "sumatif": "Deskripsi singkat asesmen akhir"
  },
  "pengayaanRemedial": {
    "pengayaan": "Kegiatan pengayaan singkat",
    "remedial": "Kegiatan remedial singkat"
  }
}`;
    return { systemPrompt, userPrompt };
  }

  if (jenisDokumen === 'ATP_PROTA') {
    const userPrompt = `Susun pemetaan Alur Tujuan Pembelajaran (ATP) / Program Tahunan / Program Semester untuk SD berdasarkan konteks:
${contextLines}
Jumlah Minggu/Unit: ${input.jumlahUnit || 6}

Kembalikan JSON dengan struktur tepat:
{
  "judulDokumen": "Alur Tujuan Pembelajaran & Pemetaan Semester",
  "capaianPembelajaranUmum": "Ringkasan CP fase tersebut",
  "daftarUnit": [
    {
      "kodeTp": "TP.1",
      "materiPokok": "Nama materi/bab",
      "tujuanPembelajaran": "Rumusan TP operasional",
      "alurMateri": "Uraian singkat lingkup materi",
      "alokasiJp": 8,
      "bulanPerkiraan": "Juli / Minggu 3-4",
      "dimensiProfil": "Bernalar Kritis, Mandiri"
    }
  ]
}
Buat sekitar ${Math.min(10, Math.max(4, Number(input.jumlahUnit) || 6))} unit berurutan yang logis.`;
    return { systemPrompt, userPrompt };
  }

  if (jenisDokumen === 'KISI_SOAL') {
    const jumlahPg = Math.min(15, Math.max(0, Number(input.jumlahPg ?? 5)));
    const jumlahIsian = Math.min(10, Math.max(0, Number(input.jumlahIsian ?? 3)));
    const jumlahUraian = Math.min(5, Math.max(0, Number(input.jumlahUraian ?? 2)));
    const userPrompt = `Susun Kisi-Kisi, Naskah Soal Evaluasi SD, dan Kunci Jawaban untuk konteks berikut:
${contextLines}
Jenis Ujian/Penilaian: ${input.jenisPenilaian || 'Asesmen Formatif / Sumatif Harian'}
Jumlah Soal: ${jumlahPg} Pilihan Ganda (A-D), ${jumlahIsian} Isian Singkat, ${jumlahUraian} Uraian.

Kembalikan JSON dengan struktur tepat:
{
  "judulPaket": "Judul asesmen/ulangan",
  "petunjukUmum": "Petunjuk pengerjaan singkat untuk siswa SD",
  "kisiKisi": [
    { "nomor": 1, "indikatorSoal": "Indikator soal spesifik", "bentuk": "PG | Isian | Uraian", "levelKognitif": "C1/C2/C3/C4" }
  ],
  "soalPg": [
    { "nomor": 1, "pertanyaan": "Teks soal jelas", "pilihan": { "A": "...", "B": "...", "C": "...", "D": "..." }, "kunci": "A", "pembahasan": "Alasan singkat" }
  ],
  "soalIsian": [
    { "nomor": 1, "pertanyaan": "Teks isian singkat ...", "kunci": "Jawaban singkat" }
  ],
  "soalUraian": [
    { "nomor": 1, "pertanyaan": "Pertanyaan uraian", "kunci": "Alternatif jawaban / rubrik skor", "skorMaksimal": 5 }
  ]
}
Pastikan jumlah item pada soalPg=${jumlahPg}, soalIsian=${jumlahIsian}, soalUraian=${jumlahUraian}, dan kisiKisi mencakup seluruh nomor soal secara akurat.`;
    return { systemPrompt, userPrompt };
  }

  if (jenisDokumen === 'LKPD') {
    const userPrompt = `Susun Lembar Kerja Peserta Didik (LKPD) SD yang menarik dan mudah dipahami siswa untuk konteks berikut:
${contextLines}
Model Kerja: ${input.modelKerja || 'Kelompok / Diskusi'}

Kembalikan JSON dengan struktur tepat:
{
  "judulLkpd": "Judul LKPD menarik",
  "tujuanKegiatan": "Tujuan kegiatan bagi siswa",
  "petunjukBelajar": ["Petunjuk 1", "Petunjuk 2", "Petunjuk 3"],
  "alatDanBahan": ["Alat/bahan 1", "Alat/bahan 2"],
  "langkahKegiatan": ["Langkah 1", "Langkah 2", "Langkah 3"],
  "pertanyaanDiskusi": [
    { "nomor": 1, "pertanyaan": "Pertanyaan pemandu untuk diisi siswa", "catatanKunci": "Panduan jawaban bagi guru" }
  ],
  "refleksiSiswa": "Pertanyaan refleksi singkat di akhir LKPD"
}`;
    return { systemPrompt, userPrompt };
  }

  throw new Error(`Jenis dokumen AI tidak dikenal: ${jenisDokumen}`);
}

/**
 * Memanggil Gemini API dengan fallback berurutan untuk Free Tier.
 */
async function generatePerangkatAjar({ jenisDokumen, input, customApiKey }) {
  const cfg = getGeminiConfig(customApiKey);
  if (!cfg.apiKey) {
    throw new Error(
      'GEMINI_API_KEY belum diisi di .env server. Silakan pasang API Key Gemini dari Google AI Studio (atau isi API Key pribadi di menu Pengaturan AI).'
    );
  }

  const { systemPrompt, userPrompt } = buildPrompts(jenisDokumen, input);
  let lastError = null;
  let usedModel = null;

  for (const model of cfg.models) {
    try {
      const result = await callGeminiModel({
        apiKey: cfg.apiKey,
        model,
        systemPrompt,
        userPrompt
      });
      usedModel = model;
      return { result, model: usedModel };
    } catch (err) {
      lastError = err;
      // Fallback hanya bila 404 (model belum/tidak tersedia) atau 429/503 (limit sementara)
      if (![404, 429, 503].includes(err.status)) {
        throw err;
      }
    }
  }

  // Upaya terakhir: cari model Flash/Hydrogen aktif langsung dari daftar /v1beta/models
  try {
    const discovered = await discoverFlashModel(cfg.apiKey);
    if (discovered && !cfg.models.includes(discovered)) {
      const result = await callGeminiModel({
        apiKey: cfg.apiKey,
        model: discovered,
        systemPrompt,
        userPrompt
      });
      return { result, model: discovered };
    }
  } catch (err) {
    lastError = err;
  }

  throw lastError || new Error('Gagal menghasilkan konten dari Gemini API.');
}

module.exports = {
  getGeminiConfig,
  generatePerangkatAjar
};
