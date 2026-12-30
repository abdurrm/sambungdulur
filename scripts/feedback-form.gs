/**
 * Membuat Google Form masukan SambungDulur (sekali saja).
 * Buka https://script.new, tempel isi berkas ini, jalankan `buatForm`, lalu salin hasil di Log eksekusi
 * ke FEEDBACK_FORM di src/links.ts. Teks pilihan "Jenis" harus sama dengan FORM_KINDS di src/io/feedback.ts.
 */
function buatForm() {
  const form = FormApp.create('Masukan SambungDulur');
  form
    .setTitle('Masukan SambungDulur')
    .setDescription(
      'Periksa isinya, lalu tekan Kirim. Tidak perlu akun Google.\n' +
        'Jangan menuliskan NIK, isi Kartu Keluarga, atau data pribadi keluarga.',
    )
    .setConfirmationMessage('Terima kasih, masukan Anda sudah diterima.')
    .setCollectEmail(false)
    .setLimitOneResponsePerUser(false)
    .setAllowResponseEdits(false)
    .setPublishingSummary(false);
  try {
    form.setRequireLogin(false); // hanya berlaku (dan hanya diizinkan) untuk akun Workspace
  } catch (e) {}

  const kind = form.addMultipleChoiceItem().setTitle('Jenis masukan').setRequired(true);
  kind.setChoiceValues(['Bug atau kesalahan', 'Usulan fitur', 'Pertanyaan']);
  const title = form.addTextItem().setTitle('Judul singkat').setRequired(true);
  const details = form.addParagraphTextItem().setTitle('Rincian dan hasil yang diharapkan').setRequired(true);
  const steps = form.addParagraphTextItem().setTitle('Langkah untuk mengulangi (opsional)');
  const technical = form.addParagraphTextItem().setTitle('Informasi aplikasi').setHelpText('Terisi otomatis dari aplikasi.');
  form.addTextItem().setTitle('Kontak bila ingin dibalas (opsional)');
  if (form.setPublished) form.setPublished(true);

  // Kode kolom hanya terlihat dari tautan yang sudah terisi: isi tiap kolom dengan namanya, lalu baca kembali.
  const prefilled = form
    .createResponse()
    .withItemResponse(kind.createResponse('Pertanyaan'))
    .withItemResponse(title.createResponse('title'))
    .withItemResponse(details.createResponse('details'))
    .withItemResponse(steps.createResponse('steps'))
    .withItemResponse(technical.createResponse('technical'))
    .toPrefilledUrl();
  const id = { url: form.getPublishedUrl() };
  prefilled
    .split('?')[1]
    .split('&')
    .map((pair) => pair.split('='))
    .filter(([key]) => key.indexOf('entry.') === 0)
    .forEach(([key, value]) => (id[value === 'Pertanyaan' ? 'kind' : value] = key));
  Logger.log('FEEDBACK_FORM = ' + JSON.stringify(id, null, 2));
  Logger.log('Kelola jawaban: ' + form.getEditUrl());
}
