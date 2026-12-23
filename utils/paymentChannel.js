// Mengubah data pembayaran dari Midtrans (payment_type, bank, store, dst.) menjadi nama channel
// yang enak dibaca admin, mis. "Transfer Bank - BCA VA", "GoPay", "QRIS (GoPay)".
// Hasilnya disimpan di kolom orders.payment_method (VARCHAR 50).

const BANKS = {
    bca: 'BCA', bni: 'BNI', bri: 'BRI', mandiri: 'Mandiri', permata: 'Permata',
    cimb: 'CIMB Niaga', danamon: 'Danamon', maybank: 'Maybank', bsi: 'BSI'
};

const STORES = { alfamart: 'Alfamart', indomaret: 'Indomaret' };

const PROVIDERS = {
    gopay: 'GoPay', shopeepay: 'ShopeePay', dana: 'DANA', ovo: 'OVO', linkaja: 'LinkAja',
    akulaku: 'Akulaku', kredivo: 'Kredivo'
};

// Ambil hanya karakter aman: nilai dari luar tidak pernah dipakai mentah
const clean = (value) => String(value ?? '').replace(/[^A-Za-z0-9 _()\/.-]/g, '').trim();
const pretty = (value) => clean(value).replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

export const describePaymentMethod = (payload) => {
    const type = payload?.payment_type;
    if (!type) return null;

    let label;
    switch (type) {
        case 'bank_transfer': {
            const bank = (payload.va_numbers?.[0]?.bank || (payload.permata_va_number ? 'permata' : '')).toLowerCase();
            label = bank
                ? `Transfer Bank - ${BANKS[bank] || clean(bank).toUpperCase()} VA`
                : 'Transfer Bank (Virtual Account)';
            break;
        }
        case 'echannel':
            label = 'Transfer Bank - Mandiri Bill';
            break;
        case 'credit_card': {
            const bank = clean(payload.bank).toUpperCase();
            label = bank ? `Kartu Kredit/Debit - ${bank}` : 'Kartu Kredit/Debit';
            break;
        }
        case 'cstore': {
            const store = String(payload.store || '').toLowerCase();
            label = store ? `Minimarket - ${STORES[store] || pretty(store)}` : 'Minimarket';
            break;
        }
        case 'qris': {
            const acquirer = String(payload.acquirer || '').toLowerCase();
            label = acquirer ? `QRIS (${PROVIDERS[acquirer] || pretty(acquirer)})` : 'QRIS';
            break;
        }
        default:
            label = PROVIDERS[type] || pretty(type);
    }

    return label.slice(0, 50);
};

// Apakah pelanggan sudah memilih metode bayar di Snap? Nilai awal 'midtrans' (diisi saat checkout)
// atau kosong berarti BELUM memilih.
export const isPaymentMethodChosen = (method) => {
    const value = String(method ?? '').trim().toLowerCase();
    return value !== '' && value !== 'midtrans';
};

// Penyebab pembayaran gagal, diturunkan dari status terakhir yang dilaporkan Midtrans:
//   expired     -> waktu bayar habis          denied  -> ditolak bank/penyedia
//   canceled    -> dibatalkan di Midtrans      failed  -> gagal diproses
//   not_created -> transaksi tidak pernah terbentuk di Midtrans (Midtrans 404; mis. Snap gagal dibuat
//                  atau pelanggan tidak pernah memilih metode bayar)
//   unknown     -> sebab lain (mis. admin menandai gagal secara manual)
export const getFailureReason = (transactionStatus, notCreated = false) => {
    const map = { expire: 'expired', deny: 'denied', cancel: 'canceled', failure: 'failed' };
    if (transactionStatus && map[transactionStatus]) return map[transactionStatus];
    if (notCreated) return 'not_created';
    return 'unknown';
};