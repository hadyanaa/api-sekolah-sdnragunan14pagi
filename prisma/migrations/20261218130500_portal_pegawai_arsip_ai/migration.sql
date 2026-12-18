-- AlterEnum
ALTER TYPE "RoleGuru" ADD VALUE IF NOT EXISTS 'TENDIK';

-- CreateEnum
CREATE TYPE "StatusKepegawaian" AS ENUM ('PNS', 'PPPK', 'KKI', 'HONORER');

-- AlterTable: Tambahan kolom profil portal pegawai (aman, nullable)
ALTER TABLE "guru"
ADD COLUMN "status_kepegawaian" "StatusKepegawaian",
ADD COLUMN "ttd_data" TEXT;

-- CreateTable
CREATE TABLE "arsip_pegawai" (
    "id" SERIAL NOT NULL,
    "guru_id" INTEGER NOT NULL,
    "kategori" TEXT NOT NULL,
    "jenis_dokumen" TEXT NOT NULL,
    "judul" TEXT,
    "tahun" TEXT,
    "nama_file_asli" TEXT NOT NULL,
    "nextcloud_path" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "file_size" INTEGER NOT NULL,
    "diunggah_oleh_id" INTEGER,
    "diunggah_oleh_nama" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "arsip_pegawai_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dokumen_ajar_ai" (
    "id" SERIAL NOT NULL,
    "guru_id" INTEGER,
    "pembuat_nama" TEXT NOT NULL,
    "jenis_dokumen" TEXT NOT NULL,
    "mata_pelajaran" TEXT NOT NULL,
    "fase_kelas" TEXT NOT NULL,
    "tahun_ajaran" TEXT NOT NULL,
    "judul" TEXT NOT NULL,
    "konten_json" JSONB NOT NULL,
    "is_shared" BOOLEAN NOT NULL DEFAULT true,
    "arsip_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dokumen_ajar_ai_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pengaturan_portal_pegawai" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "nama_sekolah" TEXT NOT NULL DEFAULT 'SDN Ragunan 14 Pagi',
    "kota_titimangsa" TEXT NOT NULL DEFAULT 'Jakarta',
    "nama_kepsek" TEXT NOT NULL DEFAULT '',
    "nip_kepsek" TEXT NOT NULL DEFAULT '',
    "ttd_kepsek_data" TEXT,
    "stempel_data" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pengaturan_portal_pegawai_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kuota_ai_harian" (
    "id" SERIAL NOT NULL,
    "user_key" TEXT NOT NULL,
    "tanggal" TEXT NOT NULL,
    "jumlah_pakai" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "kuota_ai_harian_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "arsip_pegawai_guru_id_kategori_idx" ON "arsip_pegawai"("guru_id", "kategori");

-- CreateIndex
CREATE INDEX "dokumen_ajar_ai_jenis_dokumen_mata_pelajaran_idx" ON "dokumen_ajar_ai"("jenis_dokumen", "mata_pelajaran");

-- CreateIndex
CREATE INDEX "dokumen_ajar_ai_guru_id_idx" ON "dokumen_ajar_ai"("guru_id");

-- CreateIndex
CREATE UNIQUE INDEX "kuota_ai_harian_user_key_tanggal_key" ON "kuota_ai_harian"("user_key", "tanggal");

-- AddForeignKey
ALTER TABLE "arsip_pegawai" ADD CONSTRAINT "arsip_pegawai_guru_id_fkey" FOREIGN KEY ("guru_id") REFERENCES "guru"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dokumen_ajar_ai" ADD CONSTRAINT "dokumen_ajar_ai_guru_id_fkey" FOREIGN KEY ("guru_id") REFERENCES "guru"("id") ON DELETE SET NULL ON UPDATE CASCADE;
