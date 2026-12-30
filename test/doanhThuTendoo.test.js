'use strict';

// ============================================================================
//  DOANH THU TENDOO — đọc ngược từ Tendoo về, đặt cạnh cột Doanh số.
//
//  Chủ dự án duyệt 22/09/2026. Đường API KHÔNG lấy từ tài liệu (Tendoo không
//  công bố tài liệu nào) mà QUAN SÁT TRỰC TIẾP trên phiên thật cùng ngày:
//
//      POST apiv3.tendoo.vn/e-invoice/v2/invoices/summary
//      { start_time, end_time, filter_date_type:"issued_date",
//        list_status:["published"], reference_type:["order","ecom_order"] }
//   -> { success:true, data:{ sum, total_amount_after_discount, total_count } }
//
//  Đã đối chiếu từng chữ số với màn hình cùng thời điểm:
//      167.790.000 / 167.790.000 / 123
//
//  ── BA ĐIỀU BỘ KIỂM NÀY PHẢI GHIM ──────────────────────────────────────────
//  1. QUY ĐỔI NGÀY. Lệch một tiếng là con số nhảy sang ngày khác mà vẫn trông
//     hợp lý — không ai nhìn ra.
//  2. THẺ KHÔNG ĐƯỢC RÒ. Thẻ ngang mật khẩu; lọt vào log hay lên màn hình là
//     rò cả tài khoản Tendoo.
//  3. VIỆC NÀY KHÔNG ĐƯỢC LÀM HỎNG VIỆC XUẤT HÓA ĐƠN. Đây là ràng buộc nặng
//     nhất: hóa đơn thuế đã phát hành thì không rút lại được.
// ============================================================================

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { test, ghiChu, chay } = require('./chay');

const Doc = require('../chung/docTongTendoo');
const KhoThe = require('../chung/khoThe');
const Quet = require('../chung/quetTendoo');
const CaiDat = require('../chung/caiDat');
const HenGio = require('../chung/henGio');

const GOC = path.join(__dirname, '..');
const doc = (f) => fs.readFileSync(path.join(GOC, f), 'utf8');

// ⚠️ Kho giả PHẢI tuần tự hóa. chrome.storage dựng lại đối tượng mới khi đọc;
// kho giả giữ nguyên tham chiếu thì mọi khẳng định về việc ghi xuống đĩa đều
// rỗng ruột. Đã dính đúng bẫy đó ngày 31/08/2026.
const khoTam = () => {
    let o = null;
    return {
        doc: async () => (o == null ? null : JSON.parse(o)),
        ghi: async (x) => { o = x == null ? null : JSON.stringify(x); },
    };
};

/** Thẻ JWT giả: chỉ phần giữa là thật (JSON base64url), chữ ký là rác. */
function theGia(expGiay) {
    const than = Buffer.from(JSON.stringify({ exp: expGiay }), 'utf8')
        .toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return 'eyJhbGciOiJIUzI1NiJ9.' + than + '.chu-ky-rac';
}

const PHAN_HOI_THAT = {
    success: true,
    data: {
        sum: 167790000,
        total_count: 123,
        error_publishing_count: 0, draft_count: 0,
        total_amount_after_discount: 167790000,
        total_adjust_amount20: 0, total_tax_amount: 0,
        is_replaced: { sum: 0 }, no_invoice_order_count: 0,
    },
};

ghiChu('── QUY ĐỔI NGÀY: lệch một tiếng là sai sổ kế toán ──');

test('⭐⭐⭐ một ngày Việt Nam -> đúng cặp mốc UTC mà Tendoo dùng', () => {
    // Đây là con số THẬT trang Tendoo gửi khi chọn 01/09 -> 22/09/2026.
    const k = Quet.khoangNgayVN('2026-09-01');
    assert.strictEqual(k.tu, '2026-08-31T17:00:00.000Z',
        '00:00 giờ VN phải là 17:00Z HÔM TRƯỚC — sai là số nhảy sang ngày khác');
    assert.strictEqual(k.den, '2026-09-01T16:59:59.999Z');
});

test('⭐⭐⭐ khoảng đúng một ngày, không hụt không tràn', () => {
    const k = Quet.khoangNgayVN('2026-09-22');
    const dai = Date.parse(k.den) - Date.parse(k.tu);
    assert.strictEqual(dai, 24 * 3600 * 1000 - 1,
        'khoảng không đúng một ngày -> đếm thiếu hoặc đếm trùng hóa đơn');
});

test('⭐⭐ ngày cuối tháng sang đầu tháng vẫn đúng', () => {
    const k = Quet.khoangNgayVN('2026-10-01');
    assert.strictEqual(k.tu, '2026-09-30T17:00:00.000Z');
});

test('⭐⭐ KHÔNG phụ thuộc múi giờ của máy đang chạy', () => {
    // Máy người dùng đặt sai múi giờ thì con số vẫn phải đúng.
    const cu = process.env.TZ;
    try {
        process.env.TZ = 'America/New_York';
        const a = Quet.khoangNgayVN('2026-09-01');
        process.env.TZ = 'Asia/Tokyo';
        const b = Quet.khoangNgayVN('2026-09-01');
        assert.deepStrictEqual(a, b, 'đổi múi giờ máy mà kết quả đổi theo');
        assert.strictEqual(a.tu, '2026-08-31T17:00:00.000Z');
    } finally { process.env.TZ = cu; }
});

test('ngày hỏng -> null, không đoán bừa', () => {
    for (const x of ['', null, '2026-9-1', 'hôm nay', '20260901']) {
        assert.strictEqual(Quet.khoangNgayVN(x), null, String(x));
    }
});

ghiChu('── BÓC PHẢN HỒI THẬT ──');

test('⭐⭐⭐ bóc đúng ba con số của phản hồi THẬT ngày 22/09/2026', () => {
    const k = Doc.boc(PHAN_HOI_THAT);
    assert.strictEqual(k.ok, true);
    assert.strictEqual(k.doanhThuTruocThue, 167790000);
    assert.strictEqual(k.tongTienDonHang, 167790000);
    assert.strictEqual(k.soLuong, 123);
});

test('⭐⭐⭐ hai con số LỆCH nhau -> phải nêu cờ, không lặng lẽ chọn một cái', () => {
    // Cửa hàng dùng để dò không chiết khấu nên hai số bằng nhau — ngày nào có
    // chiết khấu thật thì chúng lệch, và lúc ấy KHÔNG được đoán.
    const k = Doc.boc({ data: { sum: 200000000,
        total_amount_after_discount: 167790000, total_count: 123 } });
    assert.strictEqual(k.ok, true);
    assert.strictEqual(k.lech, true, 'hai số lệch mà không báo -> ghi sai sổ kế toán');
    assert.strictEqual(k.doanhThuTruocThue, 167790000,
        'phải lấy total_amount_after_discount theo nghĩa của tên gọi');
});

test('⭐⭐ hai số bằng nhau -> không nêu cờ (khỏi báo động giả)', () => {
    assert.strictEqual(Doc.boc(PHAN_HOI_THAT).lech, false);
});

test('⭐⭐⭐ thiếu MỘT trong ba con số -> hỏng CẢ, không lấy tạm phần còn lại', () => {
    const thieu = [
        { sum: 1, total_count: 2 },                              // thiếu doanh thu
        { total_amount_after_discount: 1, total_count: 2 },      // thiếu tổng đơn
        { sum: 1, total_amount_after_discount: 1 },              // thiếu số lượng
    ];
    for (const d of thieu) {
        const k = Doc.boc({ data: d });
        assert.strictEqual(k.ok, false, JSON.stringify(d));
    }
});

test('⭐⭐ số lẻ, số âm, chuỗi, số quá lớn đều bị từ chối', () => {
    const xau = [1.5, -1, '167790000', NaN, Infinity, Number.MAX_SAFE_INTEGER + 2];
    for (const v of xau) {
        const k = Doc.boc({ data: { sum: v,
            total_amount_after_discount: v, total_count: 1 } });
        assert.strictEqual(k.ok, false, String(v));
    }
});

test('phản hồi rỗng / thiếu data -> hỏng, không nổ', () => {
    for (const x of [null, undefined, {}, { data: null }, { data: 5 }]) {
        assert.strictEqual(Doc.boc(x).ok, false);
    }
});

ghiChu('── THẺ RA VÀO: ngang mật khẩu, không được rò ──');

test('⭐⭐⭐ đọc đúng hạn dùng ghi trong thẻ', () => {
    // Thẻ thật quan sát được: cấp 15:54 22/09, hết 15:54 22/10 (~30 ngày).
    const het = Math.floor(Date.UTC(2026, 9, 22, 8, 54, 25) / 1000);
    assert.strictEqual(KhoThe.hanCuaThe(theGia(het)), het * 1000);
});

test('⭐⭐ thẻ không đọc được -> coi như HẾT HẠN, không dùng liều', () => {
    for (const x of [null, '', 'abc', 'a.b', 'a.b.c.d', 'a.khong-phai-base64.c']) {
        assert.strictEqual(KhoThe.hanCuaThe(x), null, String(x));
        assert.strictEqual(KhoThe.conDung(x), false, String(x));
    }
});

test('⭐⭐⭐ thẻ sắp hết hạn bị coi là KHÔNG dùng được (lề an toàn)', () => {
    const nay = Date.now();
    const sapHet = theGia(Math.floor((nay + 60 * 60 * 1000) / 1000));   // còn 1 giờ
    assert.strictEqual(KhoThe.conDung(sapHet, nay), false,
        'nhận một thẻ sắp tắt là lượt quét chết giữa chừng');
    const conLau = theGia(Math.floor((nay + 20 * 24 * 3600 * 1000) / 1000));
    assert.strictEqual(KhoThe.conDung(conLau, nay), true);
});

test('⭐⭐⭐ thẻ sống ngắn: lề là 1/4 đời thẻ, không phải 6 giờ', () => {
    const nay = Date.parse('2026-12-30T10:00:00Z');
    const the = theGia(nay / 1000 + 3600);                  // sống 1 giờ
    assert.strictEqual(KhoThe.conDung(the, nay, nay), true, 'thẻ vừa lấy mà coi là hỏng');
    assert.strictEqual(KhoThe.conDung(the, nay + 44 * 60000, nay), true);
    assert.strictEqual(KhoThe.conDung(the, nay + 46 * 60000, nay), false, 'còn dưới 15 phút');
    assert.strictEqual(KhoThe.conDung(the, nay), false, 'không biết lúc cất thì lề 6 giờ như cũ');
});

test('⭐⭐ thẻ dài ngày: lề vẫn đúng 6 giờ dù biết lúc cất', () => {
    const nay = Date.parse('2026-12-30T10:00:00Z');
    const het = nay + 30 * 864e5;
    const the = theGia(het / 1000);
    assert.strictEqual(KhoThe.conDung(the, het - 6 * 3600e3 - 1000, nay), true);
    assert.strictEqual(KhoThe.conDung(the, het - 6 * 3600e3 + 1000, nay), false);
});

test('⭐⭐ thẻ cực ngắn: lề không xuống dưới 1 phút', () => {
    const nay = Date.parse('2026-12-30T10:00:00Z');
    const the = theGia(nay / 1000 + 120);                   // sống 2 phút
    assert.strictEqual(KhoThe.conDung(the, nay + 59000, nay), true);
    assert.strictEqual(KhoThe.conDung(the, nay + 61000, nay), false);
});

test('⭐⭐ đọc thẻ và bảng cài đặt đều tính lề theo lúc cất', async () => {
    const kho = KhoThe.taoKhoThe(khoTam());
    const nay = Date.now();
    await kho.ghi('a', theGia(Math.floor(nay / 1000) + 3600), 'v4');
    assert.ok(await kho.doc('a', nay + 1000), 'thẻ 1 giờ vừa cất mà đọc không ra');
    assert.strictEqual((await kho.lietKe(nay + 1000))[0].conDung, true);
    assert.strictEqual(await kho.doc('a', nay + 50 * 60000), null);
});

test('⭐⭐⭐ lietKe() KHÔNG BAO GIỜ trả chuỗi thẻ ra ngoài', async () => {
    // Danh sách này đi thẳng vào DOM của trang Kế toán. Rò ở đây là rò cả kho.
    const kho = khoTam();
    const k = KhoThe.taoKhoThe(kho);
    const the = theGia(Math.floor((Date.now() + 20 * 864e5) / 1000));
    await k.ghi('c?ng', the);
    const ds = await k.lietKe();
    assert.strictEqual(ds.length, 1);
    const chu = JSON.stringify(ds);
    assert.ok(!chu.includes(the), 'lietKe() làm rò nguyên cái thẻ');
    assert.ok(!chu.includes(the.split('.')[1]), 'rò phần thân của thẻ');
    assert.deepStrictEqual(Object.keys(ds[0]).sort(), ['conDung', 'hetHanLuc', 'maKH']);
});

test('⭐⭐ cất rồi đọc lại được, và ghi XUỐNG ĐĨA thật', async () => {
    const kho = khoTam();
    const the = theGia(Math.floor((Date.now() + 20 * 864e5) / 1000));
    await KhoThe.taoKhoThe(kho).ghi('c?ng', the);
    // Bộ MỚI trên cùng cái kho — đúng như tiến trình nền khởi động lại.
    assert.strictEqual(await KhoThe.taoKhoThe(kho).doc('c?ng'), the);
});

test('⭐⭐ thẻ nhớ mình do thế hệ Tendoo nào phát ra; không rõ thì null', async () => {
    const kho = khoTam();
    const the = theGia(Math.floor((Date.now() + 20 * 864e5) / 1000));
    await KhoThe.taoKhoThe(kho).ghi('c?ng', the, 'v4');
    await KhoThe.taoKhoThe(kho).ghi('ki?n', the);
    const k = KhoThe.taoKhoThe(kho);
    assert.deepStrictEqual(await k.docKemTheHe('c?ng'), { the, theHe: 'v4' });
    assert.deepStrictEqual(await k.docKemTheHe('ki?n'), { the, theHe: null });
    assert.strictEqual(await k.docKemTheHe('chua-co'), null);
    // Thẻ mới đè lên thẻ cũ thì thế hệ của thẻ cũ phải mất theo.
    await k.ghi('c?ng', the);
    assert.strictEqual((await k.docKemTheHe('c?ng')).theHe, null, 'thẻ mới mang thế hệ của thẻ cũ');
});

test('⭐⭐ thẻ hỏng thì KHÔNG cất — cất vào chỉ để sau lôi ra rồi vứt', async () => {
    const k = KhoThe.taoKhoThe(khoTam());
    for (const x of ['', 'abc', null, 'a.b.c']) {
        assert.strictEqual(await k.ghi('c?ng', x), false, String(x));
    }
});

test('⭐⭐⭐ xóa thẻ rồi thì đọc ra null — dùng khi Tendoo từ chối', async () => {
    const kho = khoTam();
    const k = KhoThe.taoKhoThe(kho);
    await k.ghi('c?ng', theGia(Math.floor((Date.now() + 20 * 864e5) / 1000)));
    await k.xoa('c?ng');
    assert.strictEqual(await KhoThe.taoKhoThe(kho).doc('c?ng'), null,
        'thẻ chết vẫn nằm lại -> lượt sau lại dùng rồi lại bị từ chối');
});

test('⭐⭐ thẻ của khách này KHÔNG lẫn sang khách khác', async () => {
    const kho = khoTam();
    const k = KhoThe.taoKhoThe(kho);
    const a = theGia(Math.floor((Date.now() + 20 * 864e5) / 1000));
    const b = theGia(Math.floor((Date.now() + 19 * 864e5) / 1000));
    await k.ghi('c?ng', a);
    await k.ghi('ki?n', b);
    assert.strictEqual(await k.doc('c?ng'), a);
    assert.strictEqual(await k.doc('ki?n'), b);
    await k.xoa('c?ng');
    assert.strictEqual(await k.doc('ki?n'), b, 'xóa khách này làm mất thẻ khách kia');
});

test('donThe() dọn thẻ đã chết, giữ thẻ còn hạn', async () => {
    const kho = khoTam();
    const k = KhoThe.taoKhoThe(kho);
    await k.ghi('chet', theGia(Math.floor((Date.now() - 864e5) / 1000)));
    await k.ghi('song', theGia(Math.floor((Date.now() + 20 * 864e5) / 1000)));
    assert.strictEqual(await k.donThe(), 1);
    const ds = await KhoThe.taoKhoThe(kho).lietKe();
    assert.deepStrictEqual(ds.map(x => x.maKH), ['song']);
});

ghiChu('── KHOẢNG CÁCH GIỮA HAI LẦN LẤY ──');

test('⭐⭐⭐ gõ nhỏ hơn 15 phút thì KÉO LÊN 15, không nhận', () => {
    // Để "1 phút" lọt là máy quay vòng gõ cửa Tendoo cả ngày rồi bị chặn tốc
    // độ — lúc ấy hỏng lây sang việc XUẤT HÓA ĐƠN.
    for (const v of ['1', '5', '14', 1, 14]) {
        assert.strictEqual(CaiDat.chuanPhutLayLai(v), 15, String(v));
    }
    assert.strictEqual(CaiDat.chuanPhutLayLai('15'), 15);
    assert.strictEqual(CaiDat.chuanPhutLayLai('60'), 60);
});

test('⭐⭐ gõ sai hẳn -> null (dùng mặc định), không nhận số rác', () => {
    for (const v of ['', null, 'abc', '-5', '1.5', '999999']) {
        assert.strictEqual(CaiDat.chuanPhutLayLai(v), null, String(v));
    }
});

test('⭐⭐⭐ denLucQuet: chưa lấy lần nào thì lấy ngay', () => {
    assert.strictEqual(Quet.denLucQuet(null, 60, Date.now()), true);
});

test('⭐⭐⭐ chưa đủ khoảng thì CHƯA lấy lại', () => {
    const nay = 1_800_000_000_000;
    assert.strictEqual(Quet.denLucQuet(nay - 59 * 60000, 60, nay), false);
    assert.strictEqual(Quet.denLucQuet(nay - 60 * 60000, 60, nay), true);
});

test('⭐⭐⭐ khoảng bé tí vẫn bị chặn dưới 15 phút ở BỘ QUÉT nữa', () => {
    // Chặn hai lớp: lúc lưu (chuanPhutLayLai) và lúc chạy. Cài đặt cũ lưu từ
    // trước khi có luật, hoặc ai đó sửa thẳng trong kho, vẫn phải bị chặn.
    const nay = 1_800_000_000_000;
    assert.strictEqual(Quet.denLucQuet(nay - 60000, 1, nay), false,
        'khoảng 1 phút lọt qua -> quay vòng gõ cửa Tendoo');
    assert.strictEqual(Quet.denLucQuet(nay - 15 * 60000, 1, nay), true);
});

ghiChu('── CÀI ĐẶT THEO KHÁCH ──');

test('⭐⭐⭐ bật đọc doanh thu KHÔNG kéo theo bật xuất hóa đơn', () => {
    // Đây là ràng buộc nặng: đọc là chỉ đọc. Bật nhầm một lịch xuất hóa đơn là
    // phát hành hóa đơn thuế mà người dùng không hề yêu cầu.
    const ra = CaiDat.chuanKhach([{
        maKH: 'c?ng', tenKH: 'c?ng',
        batDoanhThuTendoo: true, phutLayLai: '60',
        batHeThong: false, batTuChon: false,
    }], HenGio, '08:00');
    assert.strictEqual(ra[0].batDoanhThuTendoo, true);
    assert.strictEqual(ra[0].phutLayLai, 60);
    assert.notStrictEqual(ra[0].batHeThong, true, 'đọc doanh thu mà bật luôn lịch hệ thống');
    assert.notStrictEqual(ra[0].batTuChon, true, 'đọc doanh thu mà bật luôn lịch tự chọn');
});

test('⭐⭐ không tích thì KHÔNG lưu cờ (bản ghi sạch như cũ)', () => {
    const ra = CaiDat.chuanKhach([{ maKH: 'c?ng', tenKH: 'c?ng' }], HenGio, '08:00');
    assert.ok(!('batDoanhThuTendoo' in ra[0]));
});

test('⭐⭐⭐ cờ chỉ bật khi đúng giá trị true, không nhận "true" hay 1', () => {
    for (const v of ['true', 1, 'on', {}]) {
        const ra = CaiDat.chuanKhach([{ maKH: 'c?ng', batDoanhThuTendoo: v }],
                                     HenGio, '08:00');
        assert.ok(!('batDoanhThuTendoo' in ra[0]), String(v));
    }
});

ghiChu('── QUÉT MỘT KHÁCH ──');

/** Bộ nối giả, ghi lại mọi lời gọi để soi. */
function boNoiGia(tra) {
    const daGoi = [];
    return {
        daGoi,
        layTongHoaDon: async (tu, den) => {
            daGoi.push({ tu, den });
            const r = typeof tra === 'function' ? tra(daGoi.length) : tra;
            if (r instanceof Error) throw r;
            return r;
        },
    };
}

test('⭐⭐⭐ lấy được -> bản ghi đủ ba con số và ngày đúng', async () => {
    const bn = boNoiGia(PHAN_HOI_THAT);
    const kq = await Quet.quetMotKhach({
        khach: { maKH: 'c?ng', tenKH: 'Công' },
        moBoNoi: async () => bn,
        ngayCanLay: ['2026-09-22'],
        dongHo: () => 1_790_000_000_000,
    });
    assert.strictEqual(kq.banGhi.length, 1);
    const b = kq.banGhi[0];
    assert.strictEqual(b.ma_khach_hang, 'c?ng');
    assert.strictEqual(b.ngay, '2026-09-22');
    assert.strictEqual(b.doanh_thu_truoc_thue, 167790000);
    assert.strictEqual(b.so_luong_hoa_don, 123);
    assert.ok(!('loi' in b), 'lấy được mà vẫn ghi lỗi');
    // Gọi đúng khoảng UTC của ngày ấy.
    assert.strictEqual(bn.daGoi[0].tu, '2026-09-21T17:00:00.000Z');
});

test('⭐⭐⭐ CHƯA CÓ THẺ -> ghi dòng lỗi, KHÔNG im lặng để trống', async () => {
    const kq = await Quet.quetMotKhach({
        khach: { maKH: 'c?ng', tenKH: 'Công' },
        moBoNoi: async () => null,
        ngayCanLay: ['2026-09-22', '2026-09-21'],
        dongHo: () => 1_790_000_000_000,
    });
    assert.strictEqual(kq.heThong, 'CHUA_CO_THE');
    assert.strictEqual(kq.banGhi.length, 1, 'chưa có thẻ mà ghi lỗi cho mọi ngày');
    assert.ok(kq.banGhi[0].loi, 'không ghi lý do -> trên trang trống trơn không ai hiểu');
    assert.ok(!('doanh_thu_truoc_thue' in kq.banGhi[0]), 'chưa lấy được mà vẫn kèm số');
});

test('⭐⭐⭐ THẺ CHẾT giữa chừng -> DỪNG HẲN khách này, không gõ cửa tiếp', async () => {
    // Gọi tiếp 30 ngày chỉ để nhận 30 lần từ chối là quấy máy chủ, và dễ bị
    // chặn tốc độ — lúc ấy hỏng lây sang việc xuất hóa đơn.
    const loi = Object.assign(new Error('Phiên Tendoo đã hết hạn'), { ma: 'HET_PHIEN' });
    const bn = boNoiGia(loi);
    const kq = await Quet.quetMotKhach({
        khach: { maKH: 'c?ng' },
        moBoNoi: async () => bn,
        ngayCanLay: ['2026-09-22', '2026-09-21', '2026-09-20'],
        dongHo: () => 1_790_000_000_000,
    });
    assert.strictEqual(bn.daGoi.length, 1, 'thẻ chết rồi vẫn gọi tiếp');
    assert.strictEqual(kq.heThong, 'THE_CHET');
    assert.strictEqual(kq.banGhi.length, 1);
    assert.ok(kq.banGhi[0].loi);
});

test('⭐⭐ MẤT MẠNG -> cũng dừng, ngày sau chắc chắn cũng hỏng', async () => {
    const bn = boNoiGia(Object.assign(new Error('mất mạng'), { ma: 'MAT_MANG' }));
    const kq = await Quet.quetMotKhach({
        khach: { maKH: 'c?ng' }, moBoNoi: async () => bn,
        ngayCanLay: ['2026-09-22', '2026-09-21'], dongHo: () => 1,
    });
    assert.strictEqual(bn.daGoi.length, 1);
    assert.strictEqual(kq.heThong, 'MAT_MANG');
});

test('⭐⭐⭐ một ngày hỏng KHÔNG chặn các ngày còn lại', async () => {
    // Lỗi lẻ của một ngày (máy chủ trả rác) thì vẫn đi tiếp — khác hẳn thẻ chết.
    const bn = boNoiGia((lan) => (lan === 1 ? { data: { sum: 'rác' } } : PHAN_HOI_THAT));
    const kq = await Quet.quetMotKhach({
        khach: { maKH: 'c?ng' }, moBoNoi: async () => bn,
        ngayCanLay: ['2026-09-22', '2026-09-21', '2026-09-20'], dongHo: () => 1,
    });
    assert.strictEqual(bn.daGoi.length, 3, 'một ngày rác mà bỏ luôn các ngày sau');
    assert.strictEqual(kq.banGhi.filter(b => b.loi).length, 1);
    assert.strictEqual(kq.banGhi.filter(b => !b.loi).length, 2);
});

test('⭐⭐⭐ THÔNG BÁO LỖI không bao giờ mang theo thẻ', async () => {
    // Thông báo này đi thẳng vào cơ sở dữ liệu Sell rồi lên màn hình.
    const the = theGia(Math.floor((Date.now() + 20 * 864e5) / 1000));
    const bn = boNoiGia(Object.assign(new Error('Tendoo trả lỗi 500 khi gọi với ' + the),
                                      { ma: 'MAY_CHU_LOI' }));
    const kq = await Quet.quetMotKhach({
        khach: { maKH: 'c?ng' }, moBoNoi: async () => bn,
        ngayCanLay: ['2026-09-22'], dongHo: () => 1,
    });
    const chu = JSON.stringify(kq.banGhi);
    assert.ok(!chu.includes(the), 'thông báo lỗi làm rò thẻ vào cơ sở dữ liệu Sell');
});

ghiChu('── ĐÃ CHỐT hay CHỈ LÀ SỐ TẠM (lỗi thật 02/10/2026: PA lệch 15.310.000) ──');

test('⭐⭐⭐ lấy LÚC NGÀY CÒN ĐANG DIỄN RA -> chưa chốt', () => {
    // 23/09 lúc 08:00 giờ VN = 23/09 01:00Z. Ngày 23/09 chưa hết -> số tạm.
    const luc = Date.UTC(2026, 8, 23, 1, 0, 0);
    assert.strictEqual(Quet.daChot('2026-09-23', luc), false,
        'số lấy lúc 8 giờ sáng mà bị coi là chốt -> hóa đơn phát hành sau 8 giờ mất vĩnh viễn');
});

test('⭐⭐⭐ lấy SAU khi ngày kết thúc -> đã chốt', () => {
    // 24/09 00:00:01 giờ VN = 23/09 17:00:01Z -> 23/09 đã hết.
    const luc = Date.UTC(2026, 8, 23, 17, 0, 1);
    assert.strictEqual(Quet.daChot('2026-09-23', luc), true);
});

test('⭐⭐ đúng 23:59:59.999 giờ VN vẫn CHƯA chốt (sát nút không tính)', () => {
    const luc = Date.parse(Quet.khoangNgayVN('2026-09-23').den);
    assert.strictEqual(Quet.daChot('2026-09-23', luc), false,
        'đúng giây cuối mà coi là chốt -> có thể sót tờ phát hành trong mili-giây cuối');
    assert.strictEqual(Quet.daChot('2026-09-23', luc + 1), true);
});

test('⭐⭐ ngày hỏng -> không chốt (không đoán bừa)', () => {
    assert.strictEqual(Quet.daChot('bậy', Date.now()), false);
});

test('⭐⭐⭐ dòng lấy được mang cờ da_chot ĐÚNG theo giờ lấy', async () => {
    const bn = boNoiGia(PHAN_HOI_THAT);
    // Lấy hôm nay (đang diễn ra) và hôm qua (đã hết) cùng lúc 10:00 ngày 23/09.
    const luc = Date.UTC(2026, 8, 23, 3, 0, 0);
    const kq = await Quet.quetMotKhach({
        khach: { maKH: 'c?ng' }, moBoNoi: async () => bn,
        ngayCanLay: ['2026-09-23', '2026-09-22'], dongHo: () => luc,
    });
    const theoNgay = Object.fromEntries(kq.banGhi.map(b => [b.ngay, b.da_chot]));
    assert.strictEqual(theoNgay['2026-09-23'], false, 'hôm nay chưa hết mà bị đánh dấu chốt');
    assert.strictEqual(theoNgay['2026-09-22'], true, 'hôm qua đã hết mà không đánh dấu chốt');
});

ghiChu('── MÃ CỬA HÀNG TRONG THẺ (khách dùng chung cửa hàng) ──');

/** Thẻ giả có thêm trường tùy ý trong phần giữa. */
function theGiaCo(expGiay, them) {
    const than = Buffer.from(JSON.stringify({ exp: expGiay, ...them }), 'utf8')
        .toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return 'eyJhbGciOiJIUzI1NiJ9.' + than + '.chu-ky-rac';
}

test('⭐⭐⭐ đọc đúng business_id ghi trong thẻ', () => {
    const the = theGiaCo(9999999999, { business_id: '2c683a17-09ab-4655-8dbf-50ca8105373c' });
    assert.strictEqual(KhoThe.cuaHangCuaThe(the), '2c683a17-09ab-4655-8dbf-50ca8105373c');
});

test('⭐⭐ thẻ không có / có business_id lạ -> null, không nhận rác', () => {
    assert.strictEqual(KhoThe.cuaHangCuaThe(theGiaCo(9999999999, {})), null);
    assert.strictEqual(KhoThe.cuaHangCuaThe(theGiaCo(9999999999, { business_id: 'x"; DROP' })), null);
    assert.strictEqual(KhoThe.cuaHangCuaThe(theGiaCo(9999999999, { business_id: 123 })), null);
    assert.strictEqual(KhoThe.cuaHangCuaThe('khong-phai-the'), null);
});

ghiChu('── LẤP SỐ LIỆU QUÁ KHỨ ──');

test('⭐⭐ cacNgayCanLay: mới nhất trước, đủ số ngày', () => {
    const ds = Quet.cacNgayCanLay('2026-09-22', 3);
    assert.deepStrictEqual(ds, ['2026-09-22', '2026-09-21', '2026-09-20']);
});

test('⭐⭐ mặc định chỉ lấy hôm nay', () => {
    assert.deepStrictEqual(Quet.cacNgayCanLay('2026-09-22'), ['2026-09-22']);
});

test('⭐⭐ số ngày lùi bị chặn trên, không cho đòi cả nghìn ngày', () => {
    assert.ok(Quet.cacNgayCanLay('2026-09-22', 99999).length <= 400,
        'không chặn -> một lần bấm là vài nghìn lời gọi sang Tendoo');
});

ghiChu('── GIỮ NGUYÊN NẾP CŨ (không được phá) ──');

test('⭐⭐⭐ đường đẩy doanh thu KHÁC đường ghi kết quả xuất hóa đơn', () => {
    const D = require('../chung/dayVeSell');
    assert.strictEqual(D.DUONG_API, '/api/extension/hoa-don/ghi-nhan');
    assert.strictEqual(D.DUONG_DOANH_THU_TENDOO, '/api/extension/hoa-don/doanh-thu-tendoo');
    assert.notStrictEqual(D.DUONG_API, D.DUONG_DOANH_THU_TENDOO,
        'trộn hai đường là số đọc ngược đè lên số xuất hóa đơn');
});

test('⭐⭐⭐ guiCacDong KHÔNG truyền đường thì vẫn về đường cũ', async () => {
    const D = require('../chung/dayVeSell');
    let daGoi = '';
    const fetchGia = async (url) => { daGoi = url; return { ok: true, json: async () => ({ thanh_cong: true }) }; };
    await D.guiCacDong([{ ma_khach_hang: 'x' }],
        { sellUrl: 'http://x', sellToken: 't' }, fetchGia);
    assert.ok(daGoi.endsWith(D.DUONG_API), 'đổi mặc định là mọi kết quả cũ đi sai chỗ');
});

/**
 * Bỏ chú thích để soi MÃ THẬT.
 *
 * ⚠️ Bản đầu của bài kiểm ngay dưới bắt nhầm chính DÒNG CHÚ THÍCH giải thích
 * "không đụng sổ ghi dấu" — đỏ vì lý do sai. Một bài kiểm đỏ vì lý do sai thì
 * còn thấy mà sửa; nguy hiểm hơn là ngày nào đó nó xanh vì lý do sai.
 */
function chiMa(s) {
    return s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

test('⭐⭐⭐ bộ quét KHÔNG đụng sổ ghi dấu hay khóa chạy', () => {
    // Ràng buộc nặng nhất: việc đọc không được chen vào việc xuất hóa đơn.
    const s = chiMa(doc('chung/quetTendoo.js'));
    for (const cam of ['soGhiDau', 'hangDoi', 'giuKhoa', 'taoLenh',
                       'layLenhCho', 'doiTaiKhoan']) {
        assert.ok(!s.includes(cam),
            `quetTendoo.js nhắc tới ${cam} — bộ đọc phải đứng hoàn toàn ngoài đường xuất hóa đơn`);
    }
});

test('⭐⭐⭐ bộ quét trong nền LUÔN nhường khi đang xuất hóa đơn', () => {
    const s = doc('background.js');
    const i = s.indexOf('async function quetDoanhThuTendoo');
    assert.ok(i > 0, 'không tìm thấy bộ quét trong nền');
    const than = s.slice(i, i + 3000);
    assert.ok(than.includes('KHOA_KHOA_CHAY') && than.includes('DANG_XUAT_HOA_DON'),
        'bộ quét không kiểm khóa chạy -> chen ngang lượt xuất hóa đơn');
});

test('⭐⭐⭐ chuông quét TÁCH RỜI chuông xuất hóa đơn', () => {
    // Tắt lịch xuất hóa đơn KHÔNG được làm chết việc đọc doanh thu.
    const s = doc('background.js');
    const i = s.indexOf('async function dungLaiBaoThuc');
    const than = s.slice(i, s.indexOf('async function', i + 10));
    assert.ok(!than.includes('TEN_CHUONG_QUET'),
        'chuông quét bị dựng chung với chuông xuất hóa đơn -> tắt lịch là mất luôn');
});

test('⭐⭐⭐ chuông quét không bị XÓA NHẦM khi dựng lại lịch xuất hóa đơn', () => {
    // dungLaiBaoThuc() xóa mọi báo thức "của mình" trước khi dựng lại. Nếu phép
    // lọc ấy nhận nhầm tên chuông quét thì mỗi lần lưu cài đặt là việc đọc
    // doanh thu chết lặng lẽ.
    assert.strictEqual(HenGio.mocTuTen('hdt-quet-tendoo'), null,
        'mocTuTen() nhận nhầm chuông quét là một mốc giờ');
});

test('⭐⭐ phần nền xử lý chuông quét TRƯỚC khi lọc mốc giờ', () => {
    // ⚠️ Phải bỏ chú thích: chính dòng chú thích giải thích "mocTuTen sẽ trả
    // null" đứng TRƯỚC đoạn mã, nên bản đầu của bài kiểm đỏ vì lý do sai.
    const s = chiMa(doc('background.js'));
    const i = s.indexOf('chrome.alarms.onAlarm.addListener');
    assert.ok(i > 0, 'không tìm thấy bộ bắt chuông');
    // Cắt tới HẾT thân hàm thay vì đếm ký tự: đếm ký tự thì thêm vài dòng chú
    // thích là bài kiểm đỏ vì lý do sai — mà chính bản đầu đã dính đúng thế.
    const than = s.slice(i, s.indexOf('\n});', i));
    const iQuet = than.indexOf('TEN_CHUONG_QUET');
    const iMoc = than.indexOf('mocTuTen');
    assert.ok(iQuet >= 0, 'bộ bắt chuông không hề xét chuông quét');
    assert.ok(iMoc >= 0, 'không thấy phép lọc mốc giờ — bài kiểm đang soi nhầm chỗ');
    assert.ok(iQuet < iMoc,
        'xét mốc giờ trước thì chuông quét bị trả về sớm, không bao giờ chạy');
});

ghiChu('── LỜI GỌI GỬI SANG TENDOO: sai một tham số là sai cả sổ ──');

/** Dựng bộ nối thật với fetch giả, bắt lấy đúng thân yêu cầu nó gửi đi. */
async function batThanYeuCau() {
    const BoNoi = require('../tendoo/boNoi');
    let daGui = null;
    const bn = BoNoi.taoBoNoi({
        layToken: async () => 'the-gia',
        goiMang: async (url, o) => {
            daGui = { url, ...o, than: JSON.parse(o.body) };
            return { ok: true, status: 200, json: async () => PHAN_HOI_THAT };
        },
    });
    await bn.layTongHoaDon('2026-09-21T17:00:00.000Z', '2026-09-22T16:59:59.999Z');
    return daGui;
}

test('⭐⭐⭐ CHỈ lấy hóa đơn ĐÃ PHÁT HÀNH, không lấy tab khác', async () => {
    // Bỏ lọc này là tiền của hóa đơn CHƯA phát hành cũng vào sổ kế toán —
    // tức là báo doanh thu cho những tờ chưa hề gửi cơ quan thuế.
    const g = await batThanYeuCau();
    assert.deepStrictEqual(g.than.list_status, ['published'],
        'lọc sai tab -> đếm cả hóa đơn chưa phát hành');
});

test('⭐⭐⭐ tính theo NGÀY PHÁT HÀNH, không phải ngày tạo đơn', async () => {
    // Đơn tạo hôm qua mà phát hành hôm nay thì thuộc về HÔM NAY — đúng như
    // trang Tendoo đang hiện. Lấy nhầm `created_date` là mọi con số lệch ngày.
    const g = await batThanYeuCau();
    assert.strictEqual(g.than.filter_date_type, 'issued_date',
        'tính theo ngày tạo đơn -> hóa đơn bị tính sang ngày khác');
});

test('⭐⭐ gửi đúng khoảng ngày được truyền vào, không tự chế', async () => {
    const g = await batThanYeuCau();
    assert.strictEqual(g.than.start_time, '2026-09-21T17:00:00.000Z');
    assert.strictEqual(g.than.end_time, '2026-09-22T16:59:59.999Z');
});

test('⭐⭐ gọi đúng đường summary, bằng POST, kèm thẻ', async () => {
    const g = await batThanYeuCau();
    assert.ok(g.url.endsWith('/e-invoice/v2/invoices/summary'), g.url);
    assert.strictEqual(g.method, 'POST');
    assert.strictEqual(g.headers.Authorization, 'Bearer the-gia');
});

test('⭐⭐⭐ đường này CHỈ ĐỌC — không đụng đường phát hành hóa đơn', () => {
    // Tendoo có /e-invoice/v2/invoices/viettel/issue và .../batch-issue trong
    // cùng họ. Bộ nối TUYỆT ĐỐI không được biết tới chúng.
    const s = chiMa(doc('tendoo/boNoi.js'));
    // ⚠️ So theo ĐƯỜNG DẪN, không so theo từ lẻ: chuỗi 'issued_date' có chữ
    // 'issue' trong nó, nên bản đầu đỏ vì lý do sai.
    for (const cam of ['/issue', 'batch-issue', 'cancelTransaction',
                       '/cancel', 'adjust-invoice']) {
        assert.ok(!s.includes(cam),
            `boNoi.js nhắc tới "${cam}" — bộ đọc doanh thu không được chạm vào đường phát hành`);
    }
});

ghiChu('── THẺ KHÔNG ĐƯỢC RÒ RA NGOÀI KHO ──');

test('⭐⭐⭐ không file nào ghi thẻ ra console', () => {
    for (const f of ['chung/khoThe.js', 'chung/quetTendoo.js',
                     'sell/chenCotKeToan.js', 'background.js']) {
        const s = doc(f);
        for (const dong of s.split('\n')) {
            if (!/console\.(log|warn|error|info)/.test(dong)) continue;
            assert.ok(!/\bthe\b|token|Token/.test(dong.replace(/\/\/.*$/, '')),
                `${f}: có dòng console nhắc tới thẻ -> ${dong.trim().slice(0, 80)}`);
        }
    }
});

test('⭐⭐⭐ lệnh hỏi tình trạng thẻ CHỈ trả mã khách và hạn', () => {
    const s = doc('background.js');
    const i = s.indexOf("'hdt-tinh-trang-the'");
    assert.ok(i > 0, 'không có lệnh hỏi tình trạng thẻ');
    const than = s.slice(i, i + 400);
    assert.ok(than.includes('lietKe'),
        'phải đi qua lietKe() — hàm duy nhất cam kết không trả chuỗi thẻ');
    assert.ok(!/\.doc\(/.test(than), 'gọi doc() ở đây là trả nguyên thẻ ra ngoài');
});

test('⭐⭐⭐ giao diện KHÔNG bao giờ đọc chuỗi thẻ', () => {
    // Phần nền trả về `trangThaiThe` (mã khách + hạn). Một trường tên trống
    // trơn là `the` trên đường truyền bị CẤM hẳn: nó mời người sửa sau này
    // tưởng trong đó có chuỗi thẻ rồi đem đi hiện lên màn hình.
    const s = chiMa(doc('sell/chenCotKeToan.js'));
    assert.ok(!/\.the\b/.test(s),
        'giao diện đọc một trường tên `the` — phải là trangThaiThe cho rõ nghĩa');
    const n = chiMa(doc('background.js'));
    const i = n.indexOf("'hdt-tinh-trang-the'");
    assert.ok(i > 0);
    assert.ok(!/\bthe:\s/.test(n.slice(i, i + 400)),
        'phần nền trả về một trường tên `the` — dễ bị hiểu nhầm là chuỗi thẻ');
});

test('⭐⭐ nhặt thẻ là VIỆC PHỤ, không được chặn lượt xuất hóa đơn', () => {
    const s = doc('background.js');
    const i = s.indexOf('function nhatTheCua');
    assert.ok(i > 0);
    const than = s.slice(i, i + 900);
    assert.ok(than.includes('catch('), 'nhặt thẻ không nuốt lỗi -> hỏng cả lượt xuất hóa đơn');
    // Gọi mà KHÔNG await: hàm không được khai là async, và nơi gọi không await.
    assert.ok(!/^\s*async function nhatTheCua/m.test(s),
        'nhatTheCua khai async -> dễ bị await rồi làm chậm lượt xuất hóa đơn');
});

ghiChu('── GIAO DIỆN ──');

test('⭐⭐ không có dấu huyền trong khối CSS (đã từng làm chết cả file)', () => {
    const s = doc('sell/chenCotKeToan.js');
    const m = /const KIEU = `([\s\S]*?)`;/.exec(s);
    assert.ok(m, 'không tìm thấy khối CSS');
    assert.ok(!m[1].includes('`'), 'dấu huyền trong chuỗi mẫu -> file chết lúc chạy');
});

test('⭐⭐ manifest: trang Kế toán được nạp đúng một file', () => {
    const m = JSON.parse(doc('manifest.json'));
    const khoi = m.content_scripts.find(c =>
        c.matches.some(x => x.includes('ke-toan-tong-hop')));
    assert.ok(khoi, 'chưa khai trang Kế toán trong manifest');
    // nhipDo trước, đúng nếp mọi nhóm khác: nó giữ MỌI con số thời gian của dự
    // án, và file nào cũng có thể cần tới.
    assert.deepStrictEqual(khoi.js, ['chung/nhipDo.js', 'sell/chenCotKeToan.js']);
    // Phải có cả ba địa chỉ, y như trang Báo cáo khách hàng.
    assert.strictEqual(khoi.matches.length, 3);
});

test('⭐⭐⭐ manifest: KHÔNG đụng vào các khối content script cũ', () => {
    const m = JSON.parse(doc('manifest.json'));
    const cu = m.content_scripts.find(c =>
        c.matches.some(x => x.includes('bao-cao-khach-hang')));
    assert.ok(cu.js.includes('sell/chenCot.js'), 'mất bảng cài đặt cũ');
    assert.ok(!cu.js.includes('sell/chenCotKeToan.js'),
        'nhét file trang Kế toán vào trang Báo cáo -> hai bảng chồng nhau');
    const td = m.content_scripts.find(c => c.matches[0].includes('seller-v3'));
    assert.ok(td.js.includes('tendoo/nhanLenh.js'));
});

ghiChu('── NẠP THẬT PHẦN NỀN: những chỗ đọc mã không kiểm nổi ──');

/**
 * Nạp `background.js` trong node với `self`/`importScripts`/`chrome` giả.
 * Cách này đã dùng ở chayTheoHen.test.js từ 31/08 — nó cho phép GỌI THẬT hàm
 * trong phần nền thay vì chỉ soi chữ trong mã, vốn là thứ dễ xanh vì lý do sai.
 */
function napNen() {
    globalThis.self = globalThis;
    globalThis.importScripts = (...tep) => { for (const t of tep) require(path.join(GOC, t)); };
    const nghe = {};
    const kho = {};
    const chuongDaDat = [];
    const chuongDaXoa = [];
    const tinDaGuiTab = [];
    let traLoiTab = {};
    const tabDaMo = [];
    const tabDaDong = [];
    const idDaGui = [];
    let queryGia = null;
    let taoGia = null;

    // Đường đọc doanh thu đi qua tab: tab giả chạy ĐÚNG kịch bản gọi hộ thật của
    // tendoo/goiHo.js, gọi ra mạng giả của bài kiểm (đánh dấu `quaTab`).
    const GoiHo = require(path.join(GOC, 'tendoo/goiHo.js'));
    const mangCuaTrang = async (u, o) => {
        const r = await globalThis.fetch(u, { ...o, quaTab: true });
        return { status: r.status, text: async () => JSON.stringify(await r.json()) };
    };

    globalThis.chrome = {
        storage: { local: {
            async get(k) { const r = {}; for (const x of [].concat(k)) if (x in kho) r[x] = kho[x]; return r; },
            async set(o) { Object.assign(kho, o); },
            async remove(k) { for (const x of [].concat(k)) delete kho[x]; },
        } },
        alarms: {
            create: (ten, o) => chuongDaDat.push({ ten, ...o }),
            clear: async (ten) => { chuongDaXoa.push(ten); },
            clearAll: async () => {}, getAll: async () => [],
            onAlarm: { addListener: (f) => { nghe.alarm = f; } },
        },
        tabs: {
            query: async (q) => (queryGia ? queryGia(q) : []),
            create: async (o) => { tabDaMo.push(o); return taoGia ? taoGia(o) : { id: 9 }; },
            remove: async (id) => { tabDaDong.push(id); },
            get: async (id) => ({ id, status: 'complete', url: 'https://seller-v3.tendoo.vn/sales/pos' }),
            update: async () => {}, reload: async () => {},
            sendMessage: async (id, tin) => {
                if (tin.loai === GoiHo.LOAI_HOI) return { sanSang: true };
                if (tin.loai === GoiHo.LOAI_GOI) return GoiHo.goiHo(tin, mangCuaTrang);
                idDaGui.push(id);
                tinDaGuiTab.push(tin); return traLoiTab;
            },
        },
        runtime: {
            onStartup: { addListener: (f) => { nghe.khoiDong = f; } },
            onInstalled: { addListener: () => {} },
            onMessage: { addListener: (f) => { nghe.tin = f; } },
            getManifest: () => ({ version: 'thu' }),
        },
        action: { setBadgeText: () => {}, setBadgeBackgroundColor: () => {}, setTitle: () => {} },
    };
    require(path.join(GOC, 'background.js'));
    return { nghe, kho, chuongDaDat, chuongDaXoa, tinDaGuiTab, tabDaMo, tabDaDong, idDaGui,
             datTraLoiTab: (o) => { traLoiTab = o; },
             datQuery: (f) => { queryGia = f; },
             datTao: (f) => { taoGia = f; } };
}

/**
 * Gửi một tin vào phần nền và đợi câu trả lời.
 *
 * ⚠️ Lái qua ĐÚNG CỬA VÀO THẬT (bộ bắt tin, bộ bắt chuông) chứ không gọi thẳng
 * hàm nội bộ — `background.js` nạp bằng require thì hàm của nó nằm trong phạm
 * vi riêng, mà quan trọng hơn: đi qua cửa thật mới chứng minh được đường dây
 * nối đúng, chứ không chỉ chứng minh cái hàm chạy đúng khi gọi tay.
 */
function guiTin(tin) {
    return new Promise((giai) => {
        const xong = NEN.nghe.tin(tin, {}, giai);
        if (xong !== true) giai(undefined);
    });
}

const NEN = napNen();

// ⚠️ KHÓA CÀI ĐẶT THẬT của phần nền. Bản trước của bài kiểm này ghi vào 'hdt-cai-dat' —
// một khóa KHÔNG AI ĐỌC. Các bài vẫn xanh chỉ vì một bài chạy sớm hơn đã lưu cài
// đặt qua cửa thật — xanh vì lý do sai, phát hiện 02/10/2026. Lấy thẳng từ mã nền
// để không bao giờ trôi lệch nữa.
const KHOA_CAI_DAT = /const KHOA_CAI_DAT = '([^']+)'/.exec(doc('background.js'))[1];
const nhuongNhip = async (n = 30) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0)); };

test('⭐⭐⭐ chuông quét mang tên KHÔNG bị dungLaiBaoThuc xóa nhầm', async () => {
    // `dungLaiBaoThuc()` xóa mọi báo thức mà `mocTuTen()` nhận ra, rồi dựng
    // lại theo lịch xuất hóa đơn. Đặt tên chuông quét rơi vào khuôn ấy là mỗi
    // lần người dùng bấm Lưu, việc đọc doanh thu chết lặng lẽ.
    //
    // Lái qua CỬA VÀO THẬT: lưu cài đặt có khách bật đọc doanh thu.
    NEN.chuongDaDat.length = 0;
    await guiTin({ loai: 'hdt-dat-cai-dat',
                   henGio: { khach: [{ maKH: 'c?ng', tenKH: 'Công', batDoanhThuTendoo: true }] } });

    const cacTen = NEN.chuongDaDat.map(c => c.ten);
    assert.ok(cacTen.length, 'lưu cài đặt xong mà không dựng chuông quét nào');
    const quet = NEN.chuongDaDat.filter(c => HenGio.mocTuTen(c.ten) === null);
    assert.ok(quet.length,
        `mọi chuông vừa dựng đều bị mocTuTen nhận là mốc giờ (${cacTen.join(', ')}) `
        + '-> dungLaiBaoThuc sẽ xóa sạch, việc đọc doanh thu chết lặng lẽ');
    assert.ok(quet.some(c => c.periodInMinutes > 0), 'chuông quét không lặp lại');

    // ⚠️⚠️ QUAN TRỌNG NHẤT, và là chỗ đã lọt lưới một lượt gài lỗi: chuông
    // dựng ra phải mang ĐÚNG cái tên mà bộ bắt chuông chịu nhận. Đặt một tên,
    // nghe một tên khác thì chuông reo vào hư không — không báo lỗi, không ai
    // biết, cột cứ trống mãi.
    //
    // Kiểm bằng HIỆU ỨNG chứ không so tên: reo đúng cái chuông vừa dựng, rồi
    // xem bộ quét có THẬT SỰ chạy không. So tên thì phải chép hằng số sang đây,
    // mà chép là hai chỗ có thể trôi khỏi nhau.
    delete NEN.kho['hdt-quet-tendoo'];
    delete NEN.kho['hdt-kho-the'];
    for (const c of quet) NEN.nghe.alarm({ name: c.ten });
    await nhuongNhip(60);
    assert.ok(NEN.kho['hdt-quet-tendoo'],
        'reo đúng cái chuông vừa dựng mà bộ quét không hề chạy '
        + '-> tên chuông và tên bộ bắt chuông đang nghe không khớp nhau');
});

test('⭐⭐ không khách nào bật thì XÓA chuông, khỏi quét không công', async () => {
    NEN.chuongDaDat.length = 0; NEN.chuongDaXoa.length = 0;
    await guiTin({ loai: 'hdt-dat-cai-dat',
                   henGio: { khach: [{ maKH: 'c?ng', tenKH: 'Công' }] } });
    const quet = NEN.chuongDaDat.filter(c => HenGio.mocTuTen(c.ten) === null);
    assert.strictEqual(quet.length, 0, 'không ai bật mà vẫn dựng chuông quét');
    assert.ok(NEN.chuongDaXoa.length > 0, 'không xóa chuông cũ -> quét mãi dù đã tắt');
});

test('⭐⭐⭐ ĐỐI CHIẾU CỬA HÀNG trước khi cất thẻ', () => {
    // Cất nhầm thẻ khách A vào ô khách B là sau này đọc ra doanh thu của CỬA
    // HÀNG KHÁC rồi ghi thẳng vào sổ kế toán. Phép so để ở khoThe.cungCuaHang()
    // đúng nếp doiTaiKhoan.canDoiTaiKhoan() — chôn trong phần nền thì không
    // bài kiểm nào chạm tới.
    assert.strictEqual(KhoThe.cungCuaHang('ABC-123', 'ABC-123'), true);
    assert.strictEqual(KhoThe.cungCuaHang('abc-123', 'ABC-123'), true, 'phân biệt hoa thường');
    assert.strictEqual(KhoThe.cungCuaHang(' ABC-123 ', 'ABC-123'), true, 'không cắt khoảng trắng');
    assert.strictEqual(KhoThe.cungCuaHang('ABC-123', 'XYZ-999'), false,
        'cửa hàng khác nhau mà bảo giống -> thẻ khách A vào ô khách B');
    // ⚠️ RỖNG LÀ KHÔNG KHỚP. Tab chưa biết mình ở cửa hàng nào thì thà bỏ lỡ
    // một lần nhặt thẻ, còn hơn cất bừa.
    for (const [a, b] of [['', 'ABC'], ['ABC', ''], ['', ''], [null, null],
                          [undefined, 'ABC'], ['  ', 'ABC']]) {
        assert.strictEqual(KhoThe.cungCuaHang(a, b), false, `${a} / ${b}`);
    }
});

test('⭐⭐⭐ phần nền THẬT SỰ dùng phép đối chiếu ấy khi nhặt thẻ', () => {
    const s = chiMa(doc('background.js'));
    const i = s.indexOf('function nhatTheCua');
    assert.ok(i > 0, 'không tìm thấy chỗ nhặt thẻ');
    const than = s.slice(i, s.indexOf('\n}', i));
    assert.ok(/cungCuaHang\(/.test(than),
        'nhặt thẻ mà không đối chiếu cửa hàng -> thẻ khách A cất vào ô khách B');
    assert.ok(/return;/.test(than), 'đối chiếu xong mà không dừng lại khi lệch');
});

test('⭐⭐⭐ nền QUÉT ĐÚNG những ngày được truyền vào (ngayCanLay + hôm nay)', async () => {
    // Nút "Xem báo cáo" tính ngày thiếu rồi truyền xuống; nền phải quét ĐÚNG
    // các ngày ấy, cộng hôm nay. Bỏ qua ngayCanLay là cột không khớp mốc.
    const KhoMatKhau = require('../chung/khoMatKhau');
    const kho = await KhoMatKhau.taoKho();
    const mo = await KhoMatKhau.moKho(kho);
    await KhoMatKhau.ghiKhach(kho, mo.khoa, 'c?ng', {
        maCuaHang: 'CH', tenDangNhap: '+8490', matKhau: 'mk' });
    NEN.kho['hdt-kho-tai-khoan'] = kho;
    NEN.kho[KHOA_CAI_DAT] = { henGio: { bat: true, moc: [],
        khach: [{ maKH: 'c?ng', tenKH: 'Công', batDoanhThuTendoo: true }] } };
    delete NEN.kho['hdt-kho-the'];
    delete NEN.kho['hdt-quet-tendoo'];
    const theMoi = theGia(Math.floor((Date.now() + 20 * 864e5) / 1000));
    const ngayDaHoi = [];
    globalThis.fetch = async (url, o) => {
        if (String(url).includes('/auth/login'))
            return { ok: true, status: 200, json: async () => ({ data: { access_token: theMoi } }) };
        if (String(url).includes('/invoices/summary')) {
            ngayDaHoi.push(JSON.parse(o.body).start_time.slice(0, 10));  // mốc UTC ngày trước
            return { ok: true, status: 200, json: async () => PHAN_HOI_THAT };
        }
        return { ok: false, status: 404, json: async () => ({}) };
    };
    try {
        await guiTin({ loai: 'hdt-quet-tendoo-ngay', maKH: ['c?ng'],
                       ngayCanLay: ['2026-07-01', '2026-07-02'], themHomNay: false });
    } finally {
        delete globalThis.fetch; delete NEN.kho['hdt-kho-tai-khoan'];
        delete NEN.kho['hdt-kho-the'];
    }
    // start_time là 17:00Z HÔM TRƯỚC, nên 2026-07-01 -> hỏi mốc 2026-06-30.
    assert.deepStrictEqual(ngayDaHoi.sort(), ['2026-06-30', '2026-07-01'],
        'nền không quét đúng các ngày được truyền -> cột không khớp mốc');
});

/**
 * Chạy một lượt quét QUA PHẦN NỀN THẬT, bắt lại mọi lời gọi ra ngoài: ngày
 * nào được hỏi Tendoo, và dòng nào được gửi về Sell.
 */
async function chayQuetBatHet({ thePhat, tinQuet, theSan, dangNhapHong, theV4 }) {
    const KhoMatKhau = require('../chung/khoMatKhau');
    const kho = await KhoMatKhau.taoKho();
    const mo = await KhoMatKhau.moKho(kho);
    await KhoMatKhau.ghiKhach(kho, mo.khoa, 'c?ng', {
        maCuaHang: 'CH', tenDangNhap: '+8490', matKhau: 'mk' });
    NEN.kho['hdt-kho-tai-khoan'] = kho;
    NEN.kho[KHOA_CAI_DAT] = { sellUrl: 'http://sell.thu', sellToken: 'tk',
        henGio: { bat: true, moc: [],
                  khach: [{ maKH: 'c?ng', tenKH: 'Công', batDoanhThuTendoo: true }] } };
    delete NEN.kho['hdt-kho-the'];
    if (theSan) NEN.kho['hdt-kho-the'] = { the: { 'c?ng': theSan } };
    delete NEN.kho['hdt-quet-tendoo'];
    delete NEN.kho['hdt-dang-nhap-sai'];   // mỗi cảnh tự đứng riêng: các cảnh chạy sát nhau tới mức
    //  hai lần khai mật khẩu trùng mốc giờ, nên lần bị chê trước sẽ lọt sang cảnh sau.
    const ngayHoi = [];
    const hoiO = [];
    const thanTong = [];
    const thanDoiMa = [];
    const goiThang = [];
    let guiSell = null;
    globalThis.fetch = async (url, o) => {
        const u = String(url);
        if (u.includes('tendoo.vn')) hoiO.push(new URL(u).host + ' ' + new URL(u).pathname);
        if (u.includes('tendoo.vn') && !o.quaTab) goiThang.push(u);
        if (u.includes('/auth/login') && dangNhapHong)
            return { ok: false, status: 400, json: async () => ({ code: dangNhapHong }) };
        if (u.includes('/auth/login'))
            return { ok: true, status: 200, json: async () => ({
                data: theV4 ? { code: 'ma-mot-lan' } : { access_token: thePhat } }) };
        if (u.includes('/auth/exchange-code')) {
            thanDoiMa.push(JSON.parse(o.body));
            return { ok: true, status: 200, json: async () => ({ data: { access_token: theV4 } }) };
        }
        if (u.includes('/invoices/summary')) {
            thanTong.push(JSON.parse(o.body));
            ngayHoi.push(JSON.parse(o.body).start_time);
            return { ok: true, status: 200, json: async () => PHAN_HOI_THAT };
        }
        if (u.includes('/doanh-thu-tendoo')) {
            guiSell = JSON.parse(o.body);
            return { ok: true, status: 200, json: async () => ({ thanh_cong: true }) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
    };
    let traLoi = null;
    try {
        traLoi = await guiTin(tinQuet);
    } finally {
        delete globalThis.fetch; delete NEN.kho['hdt-kho-tai-khoan'];
        delete NEN.kho['hdt-kho-the']; delete NEN.kho[KHOA_CAI_DAT];
    }
    return { ngayHoi, hoiO, thanTong, thanDoiMa, goiThang, guiSell, traLoi };
}

test('⭐⭐⭐ thẻ của thế hệ nào thì hỏi doanh thu ở API của thế hệ ấy', async () => {
    const the = theGiaCo(Math.floor((Date.now() + 20 * 864e5) / 1000), { business_id: 'ch-1' });
    const tinQuet = { loai: 'hdt-quet-tendoo-ngay', maKH: ['c?ng'],
                      ngayCanLay: ['2026-07-01'], themHomNay: false };
    const ghiLuc = Date.now();
    for (const [theSan, may] of [
        [{ the, ghiLuc, theHe: 'v4' }, 'apiv4.tendoo.vn'],
        [{ the, ghiLuc, theHe: 'v3' }, 'apiv3.tendoo.vn'],
    ]) {
        const { hoiO, thanTong } = await chayQuetBatHet({ theSan, tinQuet });
        assert.deepStrictEqual(hoiO, [may + ' /e-invoice/v2/invoices/summary'], 'thẻ ' + theSan.theHe);
        // v4 phải xin TẤT CẢ chi nhánh như trang Tendoo; v3 giữ nguyên lời gọi cũ.
        const v4 = theSan.theHe === 'v4';
        assert.strictEqual(thanTong[0].all_branches, v4 ? true : undefined);
        assert.deepStrictEqual(thanTong[0].branch_ids, v4 ? [] : undefined);
        assert.deepStrictEqual(thanTong[0].authority_status, v4 ? [] : undefined);
    }
});

const DUONG_V4 = ['apiv4.tendoo.vn /user/v2/auth/login',
                  'apiv4.tendoo.vn /user/v2/auth/exchange-code',
                  'apiv4.tendoo.vn /e-invoice/v2/invoices/summary'];
const HAN_XA = () => Math.floor((Date.now() + 20 * 864e5) / 1000);
const QUET_MOT_NGAY = { loai: 'hdt-quet-tendoo-ngay', maKH: ['c?ng'],
                        ngayCanLay: ['2026-07-01'], themHomNay: false };

test('⭐⭐⭐ v4: đăng nhập nhận MÃ, đổi lấy thẻ, rồi đọc số — tất cả ở apiv4', async () => {
    const theV4 = theGiaCo(HAN_XA(), { business_id: 'ch-1' });
    const { hoiO, guiSell, thanDoiMa, goiThang } = await chayQuetBatHet({ theV4, tinQuet: QUET_MOT_NGAY });
    assert.deepStrictEqual(hoiO, DUONG_V4);
    assert.deepStrictEqual(goiThang, [],
        'còn lời gọi đi thẳng từ tiến trình nền -> cổng Tendoo trả 403');
    assert.deepStrictEqual(thanDoiMa,
        [{ code: 'ma-mot-lan', redirect_uri: 'https://seller-v4.tendoo.vn' }]);
    assert.strictEqual(guiSell.ban_ghi[0].loi, undefined);
    assert.ok(guiSell.ban_ghi[0].doanh_thu_truoc_thue > 0, 'không có số gửi về Sell');
    assert.ok(!JSON.stringify(guiSell).includes('ma-mot-lan'), 'rò mã đăng nhập sang Sell');
    assert.ok(!JSON.stringify(guiSell).includes(theV4), 'rò thẻ sang Sell');
});

test('⭐⭐⭐ thẻ cũ KHÔNG RÕ thế hệ: đổi sang thẻ v4; đăng nhập hỏng thì vẫn dùng thẻ cũ', async () => {
    const theSan = { the: theGiaCo(HAN_XA(), { business_id: 'ch-1' }), ghiLuc: Date.now() };
    const theV4 = theGiaCo(HAN_XA() + 5, { business_id: 'ch-1' });
    const a = await chayQuetBatHet({ theSan, theV4, tinQuet: QUET_MOT_NGAY });
    assert.deepStrictEqual(a.hoiO, DUONG_V4, 'thẻ v3 còn hạn giữ cột hỏng thêm cả tháng');
    const b = await chayQuetBatHet({ theSan, dangNhapHong: 'ASILA04', tinQuet: QUET_MOT_NGAY });
    assert.deepStrictEqual(b.hoiO, [DUONG_V4[0], 'apiv3.tendoo.vn /e-invoice/v2/invoices/summary']);
});

test('⭐⭐⭐ đăng nhập hỏng -> cột trên Sell nói ĐÚNG lý do', async () => {
    for (const [ma, mau] of [['ASILA04', /khai báo lại/], ['PSID02', /cần được cập nhật/],
                             ['LA99', /LA99/]]) {
        const { guiSell } = await chayQuetBatHet({ dangNhapHong: ma, tinQuet: QUET_MOT_NGAY });
        assert.match(guiSell.ban_ghi[0].loi, mau, ma + ' -> Sell nhan: ' + guiSell.ban_ghi[0].loi);
    }
});

test('⭐⭐⭐ Tendoo trả thẻ lạ không đọc được -> nói đúng như vậy', async () => {
    const { guiSell } = await chayQuetBatHet({ theV4: 'the-khong-phai-jwt', tinQuet: QUET_MOT_NGAY });
    assert.match(guiSell.ban_ghi[0].loi, /thẻ mà extension không đọc được/);
    assert.ok(!JSON.stringify(guiSell).includes('the-khong-phai-jwt'), 'rò thẻ sang Sell');
});

test('⭐⭐⭐ khách chưa khai tài khoản -> bảo KHAI BÁO, không bảo sai mật khẩu', async () => {
    delete NEN.kho['hdt-kho-the'];
    delete NEN.kho['hdt-kho-tai-khoan'];
    NEN.kho[KHOA_CAI_DAT] = { sellUrl: 'http://sell.thu', sellToken: 'tk',
        henGio: { bat: true, moc: [], khach: [{ maKH: 'c?ng', tenKH: 'Công', batDoanhThuTendoo: true }] } };
    let goi = null;
    NEN.tabDaMo.length = 0;
    globalThis.fetch = async (u, o) => {
        assert.ok(!String(u).includes('tendoo.vn'), 'chưa có tài khoản mà vẫn gõ cửa Tendoo');
        goi = JSON.parse(o.body);
        return { ok: true, status: 200, json: async () => ({ thanh_cong: true }) };
    };
    try { await guiTin(QUET_MOT_NGAY); }
    finally { delete globalThis.fetch; delete NEN.kho[KHOA_CAI_DAT]; }
    assert.match(goi.ban_ghi[0].loi, /Chưa khai báo tài khoản/);
    assert.strictEqual(NEN.tabDaMo.length, 0, 'không có gì để đọc mà vẫn mở tab');
});

test('⭐⭐⭐ thẻ v4 bị từ chối -> vứt thẻ, lượt sau tự đăng nhập lại và có số', async () => {
    const KhoMatKhau = require('../chung/khoMatKhau');
    const kho = await KhoMatKhau.taoKho();
    const mo = await KhoMatKhau.moKho(kho);
    await KhoMatKhau.ghiKhach(kho, mo.khoa, 'c?ng', { maCuaHang: 'CH', tenDangNhap: '+8490', matKhau: 'mk' });
    const cu = theGiaCo(HAN_XA(), { business_id: 'ch-1' });
    const moi = theGiaCo(HAN_XA() + 9, { business_id: 'ch-1' });
    NEN.kho['hdt-kho-tai-khoan'] = kho;
    NEN.kho['hdt-kho-the'] = { the: { 'c?ng': { the: cu, ghiLuc: Date.now(), theHe: 'v4' } } };
    NEN.kho[KHOA_CAI_DAT] = { sellUrl: 'http://sell.thu', sellToken: 'tk',
        henGio: { bat: true, moc: [], khach: [{ maKH: 'c?ng', tenKH: 'Công', batDoanhThuTendoo: true }] } };
    const dong = [];
    const tra = (status, j) => ({ ok: status < 300, status, json: async () => j });
    globalThis.fetch = async (u, o) => {
        u = String(u);
        if (u.includes('/auth/login')) return tra(200, { data: { code: 'm' } });
        if (u.includes('/exchange-code')) return tra(200, { data: { access_token: moi } });
        if (u.includes('/summary')) {
            return o.headers.Authorization === 'Bearer ' + moi ? tra(200, PHAN_HOI_THAT) : tra(401, {});
        }
        if (u.includes('/doanh-thu-tendoo')) dong.push(JSON.parse(o.body).ban_ghi[0]);
        return tra(200, { thanh_cong: true });
    };
    try { await guiTin(QUET_MOT_NGAY); await guiTin(QUET_MOT_NGAY); }
    finally {
        delete globalThis.fetch; delete NEN.kho['hdt-kho-tai-khoan'];
        delete NEN.kho['hdt-kho-the']; delete NEN.kho[KHOA_CAI_DAT];
    }
    assert.match(dong[0].loi, /hết hạn/);
    assert.ok(!dong[1].loi && dong[1].doanh_thu_truoc_thue > 0, 'lượt sau vẫn không có số');
});

test('⭐⭐ Tendoo báo lỗi khi đọc tổng -> lý do kèm mã HTTP', async () => {
    const e = Object.assign(new Error('x'), { ma: 'MAY_CHU_LOI', trangThai: 422 });
    const kq = await Quet.docMotNgay({ layTongHoaDon: async () => { throw e; } }, '2026-07-01');
    assert.match(kq.thongBao, /mã 422/);
});

test('⭐⭐⭐ dòng gửi về Sell mang MÃ CỬA HÀNG đọc từ chính cái thẻ', async () => {
    // Không có mã cửa hàng thì Sell không biết hai khách dùng chung cửa hàng,
    // và hàng TỔNG cộng trùng (bảng tháng 9: 276.900.000 bị cộng hai lần).
    const the = theGiaCo(Math.floor((Date.now() + 20 * 864e5) / 1000),
                         { business_id: 'cua-hang-chung-01' });
    const { guiSell } = await chayQuetBatHet({ thePhat: the,
        tinQuet: { loai: 'hdt-quet-tendoo-ngay', maKH: ['c?ng'],
                   ngayCanLay: ['2026-07-01'], themHomNay: false } });
    assert.ok(guiSell && Array.isArray(guiSell.ban_ghi), 'không gửi gì về Sell');
    const dong = guiSell.ban_ghi.find(b => b.ngay === '2026-07-01');
    assert.ok(dong, 'thiếu dòng ngày 01/07');
    assert.strictEqual(dong.ma_cua_hang, 'cua-hang-chung-01',
        'dòng không mang mã cửa hàng -> Sell cộng trùng khách dùng chung cửa hàng');
    // Ngày 01/07 đã qua từ lâu -> phải đánh dấu chốt.
    assert.strictEqual(dong.da_chot, true, 'ngày đã qua mà không đánh dấu chốt');
});

test('⭐⭐⭐ quét định kỳ lấy CẢ HÔM QUA để chốt sổ (lời hứa 22/09 bị bỏ sót)', async () => {
    // Không truyền ngayCanLay -> đường quét định kỳ. Phải hỏi 2 ngày: hôm nay
    // và hôm qua. Chỉ hỏi hôm nay là hóa đơn phát hành sau lượt quét cuối cùng
    // của một ngày mất khỏi cột vĩnh viễn.
    const the = theGiaCo(Math.floor((Date.now() + 20 * 864e5) / 1000), { business_id: 'ch-1' });
    const { ngayHoi } = await chayQuetBatHet({ thePhat: the,
        tinQuet: { loai: 'hdt-quet-tendoo-ngay', maKH: ['c?ng'] } });
    assert.strictEqual(ngayHoi.length, 2,
        `quét định kỳ hỏi ${ngayHoi.length} ngày -> không đọc lại hôm qua để chốt sổ`);
    const homNay = HenGio.ngayVN();
    const homQua = HenGio.congNgay(homNay, -1);
    const daHoi = ngayHoi.map(st => new Date(Date.parse(st) + 7 * 3600e3).toISOString().slice(0, 10)).sort();
    assert.deepStrictEqual(daHoi, [homQua, homNay].sort(), 'không đúng hôm nay + hôm qua');
});

test('⭐⭐⭐ bộ quét NHƯỜNG khi khóa xuất hóa đơn đang giữ', async () => {
    NEN.kho['hdt-khoa-dang-chay'] = { mayId: 'ai-do', hetHanLuc: Date.now() + 600000 };
    const kq = await guiTin({ loai: 'hdt-quet-tendoo-ngay', maKH: ['c?ng'] });
    assert.ok(kq && kq.ok, 'lệnh quét không trả lời');
    assert.strictEqual(kq.boQua, 'DANG_XUAT_HOA_DON',
        'quét chen vào lúc đang xuất hóa đơn -> đá nhau với việc quan trọng hơn');
    assert.strictEqual(kq.daQuet, 0);
    delete NEN.kho['hdt-khoa-dang-chay'];
});

test('⭐⭐⭐ chưa có thẻ nhưng CÓ tài khoản -> TỰ ĐĂNG NHẬP API rồi đọc được', async () => {
    // Đây là điều khiến khách cả tháng không xuất hóa đơn vẫn có doanh thu:
    // không đợi lượt xuất hóa đơn nào, tự đăng nhập bằng API trong nền.
    const KhoMatKhau = require('../chung/khoMatKhau');
    const kho = await KhoMatKhau.taoKho();
    const mo = await KhoMatKhau.moKho(kho);
    await KhoMatKhau.ghiKhach(kho, mo.khoa, 'c?ng', {
        maCuaHang: 'CH-CONG', tenDangNhap: '+84379215004', matKhau: 'mk-thu-cong' });
    NEN.kho['hdt-kho-tai-khoan'] = kho;
    NEN.kho[KHOA_CAI_DAT] = { henGio: { bat: true, moc: [],
        khach: [{ maKH: 'c?ng', tenKH: 'Công', batDoanhThuTendoo: true }] } };
    delete NEN.kho['hdt-kho-the'];

    // Chặn mạng: /auth/login trả thẻ giả còn hạn; /invoices/summary trả số thật.
    const theMoi = theGia(Math.floor((Date.now() + 20 * 864e5) / 1000));
    let daDangNhap = false;
    globalThis.fetch = async (url) => {
        if (String(url).includes('/auth/login')) {
            daDangNhap = true;
            return { ok: true, status: 200,
                     json: async () => ({ data: { access_token: theMoi } }) };
        }
        if (String(url).includes('/invoices/summary')) {
            return { ok: true, status: 200, json: async () => PHAN_HOI_THAT };
        }
        return { ok: false, status: 404, json: async () => ({}) };
    };
    try {
        const kq = await guiTin({ loai: 'hdt-quet-tendoo-ngay', maKH: ['c?ng'] });
        assert.ok(kq && kq.ok, 'lệnh quét không trả lời');
        assert.strictEqual(daDangNhap, true, 'chưa có thẻ mà KHÔNG tự đăng nhập');
        const luuThe = NEN.kho['hdt-kho-the'];
        assert.ok(luuThe && luuThe.the && luuThe.the['c?ng'],
            'đăng nhập xong không cất thẻ -> lần sau lại đăng nhập');
        const so = NEN.kho['hdt-so-ghi-dau'];
        assert.ok(!so || !(so.lenh || []).length, 'việc đọc lại đẻ ra lệnh xuất hóa đơn');
    } finally {
        delete globalThis.fetch;
        delete NEN.kho['hdt-kho-tai-khoan'];
        delete NEN.kho['hdt-kho-the'];
    }
});

test('⭐⭐ device_id ỔN ĐỊNH — hai lần đăng nhập mang cùng một id', async () => {
    // device_id đổi mỗi lần đăng nhập -> Tendoo coi là thiết bị mới liên tục,
    // có thể gửi cảnh báo đăng nhập hoặc đụng giới hạn thiết bị. Phải cố định.
    // Kiểm QUA HÀNH VI: bắt device_id trong thân yêu cầu đăng nhập, chạy hai
    // lượt (xóa thẻ giữa chừng để buộc đăng nhập lại), so hai id.
    const KhoMatKhau = require('../chung/khoMatKhau');
    const kho = await KhoMatKhau.taoKho();
    const mo = await KhoMatKhau.moKho(kho);
    await KhoMatKhau.ghiKhach(kho, mo.khoa, 'c?ng', {
        maCuaHang: 'CH-CONG', tenDangNhap: '+84379215004', matKhau: 'mk' });
    NEN.kho['hdt-kho-tai-khoan'] = kho;
    NEN.kho[KHOA_CAI_DAT] = { henGio: { bat: true, moc: [],
        khach: [{ maKH: 'c?ng', tenKH: 'Công', batDoanhThuTendoo: true }] } };
    delete NEN.kho['hdt-device-id'];
    const theMoi = theGia(Math.floor((Date.now() + 20 * 864e5) / 1000));
    const idDaGui = [];
    globalThis.fetch = async (url, o) => {
        if (String(url).includes('/auth/login')) {
            idDaGui.push(JSON.parse(o.body).device_id);
            return { ok: true, status: 200, json: async () => ({ data: { access_token: theMoi } }) };
        }
        return { ok: true, status: 200, json: async () => PHAN_HOI_THAT };
    };
    try {
        await guiTin({ loai: 'hdt-quet-tendoo-ngay', maKH: ['c?ng'] });
        delete NEN.kho['hdt-kho-the'];                 // buộc lượt sau đăng nhập lại
        await guiTin({ loai: 'hdt-quet-tendoo-ngay', maKH: ['c?ng'] });
    } finally {
        delete globalThis.fetch;
        delete NEN.kho['hdt-kho-tai-khoan'];
        delete NEN.kho['hdt-kho-the'];
    }
    assert.strictEqual(idDaGui.length, 2, 'không đăng nhập đủ hai lần');
    assert.ok(idDaGui[0], 'không gửi device_id');
    assert.strictEqual(idDaGui[0], idDaGui[1],
        'device_id đổi giữa hai lần -> Tendoo thấy thiết bị mới mỗi lần');
});

test('⭐⭐⭐ khách chưa có thẻ -> ghi dòng lỗi, KHÔNG xuất hóa đơn nào', async () => {
    // Đường chạy ĐẦY ĐỦ qua phần nền: chưa có thẻ VÀ chưa khai tài khoản, nên
    // tự-đăng-nhập trả null ngay (không gọi mạng), bản ghi phải mang lý do, và
    // tuyệt đối không có lệnh xuất hóa đơn nào được sinh ra.
    delete NEN.kho['hdt-kho-tai-khoan'];
    delete NEN.kho['hdt-kho-the'];
    NEN.kho[KHOA_CAI_DAT] = { henGio: { bat: true, moc: [],
        khach: [{ maKH: 'c?ng', tenKH: 'Công', batDoanhThuTendoo: true }] } };
    const kq = await guiTin({ loai: 'hdt-quet-tendoo-ngay', maKH: ['c?ng'] });
    assert.ok(kq && kq.ok, 'lệnh quét không trả lời');
    assert.strictEqual(kq.daQuet, 1);
    assert.ok(kq.daGui >= 1, 'chưa có thẻ mà không ghi dòng lý do nào');
    // ⛔ Sổ lệnh xuất hóa đơn phải SẠCH TRƠN.
    const so = NEN.kho['hdt-so-ghi-dau'];
    assert.ok(!so || !(so.lenh || []).length,
        'việc ĐỌC doanh thu lại sinh ra lệnh trong sổ xuất hóa đơn');
});

test('⭐⭐ lệnh hỏi tình trạng thẻ chạy được và không kèm thẻ', async () => {
    const kq = await guiTin({ loai: 'hdt-tinh-trang-the' });
    assert.ok(kq && kq.ok, 'lệnh không trả lời');
    assert.ok(Array.isArray(kq.trangThaiThe));
    assert.ok(!('the' in kq), 'câu trả lời có trường tên `the`');
});

ghiChu('── ĐỌC QUA TAB TENDOO (30/12/2026): cổng Tendoo chặn nguồn chrome-extension:// ──');

const URL_TAB_PHU = 'https://seller-v4.tendoo.vn/favicon.ico';
const tra = (status, j) => ({ ok: status < 300, status, json: async () => j });

/** Khai một khách có tài khoản, bật đọc doanh thu. */
async function caiKhachThu(matKhau = 'mk') {
    const KhoMatKhau = require('../chung/khoMatKhau');
    const kho = await KhoMatKhau.taoKho();
    const mo = await KhoMatKhau.moKho(kho);
    const khai = (mk) => KhoMatKhau.ghiKhach(kho, mo.khoa, 'c?ng',
        { maCuaHang: 'CH', tenDangNhap: '+8490', matKhau: mk });
    await khai(matKhau);
    NEN.kho['hdt-kho-tai-khoan'] = kho;
    NEN.kho[KHOA_CAI_DAT] = { sellUrl: 'http://sell.thu', sellToken: 'tk',
        henGio: { bat: true, moc: [], khach: [{ maKH: 'c?ng', tenKH: 'Công', batDoanhThuTendoo: true }] } };
    delete NEN.kho['hdt-kho-the'];
    delete NEN.kho['hdt-dang-nhap-sai'];
    NEN.tabDaMo.length = 0;
    NEN.tabDaDong.length = 0;
    return { khai };
}

/** Mạng giả: Tendoo chỉ nhận lời gọi ĐI TỪ TRANG; dòng gửi về Sell được giữ lại. */
function mangTendoo({ dangNhap, tong } = {}) {
    const nk = { dangNhap: 0, tong: 0, dong: [], goiThang: 0 };
    const the = theGiaCo(Math.floor(Date.now() / 1000) + 20 * 86400, { business_id: 'ch-1' });
    globalThis.fetch = async (u, o) => {
        u = String(u);
        if (u.includes('tendoo.vn') && !o.quaTab) { nk.goiThang++; return tra(403, {}); }
        if (u.includes('/auth/login')) {
            nk.dangNhap++;
            return dangNhap ? dangNhap() : tra(200, { data: { access_token: the } });
        }
        if (u.includes('/invoices/summary')) { nk.tong++; return tong ? tong(o) : tra(200, PHAN_HOI_THAT); }
        if (u.includes('/doanh-thu-tendoo')) nk.dong.push(...JSON.parse(o.body).ban_ghi);
        return tra(200, { thanh_cong: true });
    };
    return nk;
}

function donSach() {
    delete globalThis.fetch;
    for (const k of ['hdt-kho-tai-khoan', 'hdt-kho-the', 'hdt-dang-nhap-sai']) delete NEN.kho[k];
    delete NEN.kho[KHOA_CAI_DAT];
    NEN.datQuery(null);
    NEN.datTao(null);
}

test('⭐⭐⭐ không có tab Tendoo -> mở MỘT tab phụ ngầm, đọc xong đóng', async () => {
    await caiKhachThu();
    const nk = mangTendoo();
    try { await guiTin(QUET_MOT_NGAY); } finally { donSach(); }
    assert.deepStrictEqual(NEN.tabDaMo, [{ url: URL_TAB_PHU, active: false }]);
    assert.deepStrictEqual(NEN.tabDaDong, [9]);
    assert.strictEqual(nk.goiThang, 0, 'còn lời gọi đi thẳng từ nền -> bị cổng Tendoo chặn');
    assert.ok(nk.dong[0].doanh_thu_truoc_thue > 0, nk.dong[0].loi);
});

test('⭐⭐⭐ có sẵn tab bán hàng v4 -> mượn nó, không mở không đóng gì', async () => {
    await caiKhachThu();
    NEN.datQuery(() => [{ id: 4, url: 'https://seller-v4.tendoo.vn/sales/pos', status: 'complete' }]);
    const nk = mangTendoo();
    try { await guiTin(QUET_MOT_NGAY); } finally { donSach(); }
    assert.deepStrictEqual(NEN.tabDaMo, []);
    assert.deepStrictEqual(NEN.tabDaDong, [], 'đóng mất tab bán hàng của người dùng');
    assert.ok(nk.dong[0].doanh_thu_truoc_thue > 0, nk.dong[0].loi);
});

test('⭐⭐⭐ không mở được trang Tendoo -> cột nói đúng lý do, không gõ cửa Tendoo', async () => {
    await caiKhachThu();
    NEN.datTao(() => { throw new Error('No current window'); });
    const nk = mangTendoo();
    try {
        await guiTin(QUET_MOT_NGAY);                        // chưa có thẻ
        NEN.kho['hdt-kho-the'] = { the: { 'c?ng': { theHe: 'v4', ghiLuc: Date.now(),
            the: theGiaCo(Math.floor(Date.now() / 1000) + 20 * 86400, {}) } } };
        await guiTin(QUET_MOT_NGAY);                        // đã có thẻ
    } finally { donSach(); }
    assert.strictEqual(nk.dong.length, 2);
    for (const d of nk.dong) assert.match(d.loi, /Không mở được trang Tendoo/);
    assert.strictEqual(nk.dangNhap + nk.tong + nk.goiThang, 0);
});

test('⭐⭐⭐ Tendoo chê mật khẩu -> 6 giờ sau mới thử lại (cột vẫn ghi lý do); khai lại là thử ngay', async () => {
    const { khai } = await caiKhachThu('sai');
    let tuChoi = true;
    const the = theGiaCo(Math.floor(Date.now() / 1000) + 20 * 86400, {});
    const nk = mangTendoo({ dangNhap: () => (tuChoi ? tra(400, { code: 'ASILA04' })
        : tra(200, { data: { access_token: the } })) });
    try {
        await guiTin(QUET_MOT_NGAY);
        await guiTin(QUET_MOT_NGAY);
        assert.strictEqual(nk.dangNhap, 1, 'đăng nhập sai liên tục -> dễ khóa tài khoản');
        assert.strictEqual(nk.dong.length, 2);
        assert.match(nk.dong[1].loi, /khai báo lại/);
        assert.strictEqual(nk.dong[1].loi, nk.dong[0].loi);

        NEN.kho['hdt-dang-nhap-sai']['c?ng'].luc -= 6 * 3600e3 + 1;     // qua 6 giờ
        await guiTin(QUET_MOT_NGAY);
        assert.strictEqual(nk.dangNhap, 2);

        await new Promise(r => setTimeout(r, 5));
        tuChoi = false;
        await khai('dung');                                              // khai lại
        await guiTin(QUET_MOT_NGAY);
        assert.strictEqual(nk.dangNhap, 3, 'khai lại mật khẩu mà vẫn bắt đợi');
        assert.ok(nk.dong[3].doanh_thu_truoc_thue > 0, nk.dong[3].loi);
        assert.ok(!(NEN.kho['hdt-dang-nhap-sai'] || {})['c?ng'], 'vào được rồi mà còn nhớ là sai');
        assert.ok(!JSON.stringify(nk.dong).includes(the));
    } finally { donSach(); }
});

test('⭐⭐ Tendoo sập (lỗi 500) KHÔNG bắt đợi 6 giờ', async () => {
    await caiKhachThu();
    const nk = mangTendoo({ dangNhap: () => tra(500, {}) });
    try { await guiTin(QUET_MOT_NGAY); await guiTin(QUET_MOT_NGAY); } finally { donSach(); }
    assert.strictEqual(nk.dangNhap, 2);
});

test('⭐⭐⭐ thẻ sống ngắn 1 giờ -> đọc được số, lượt sau dùng lại, không đăng nhập mỗi lượt', async () => {
    await caiKhachThu();
    const the1h = theGiaCo(Math.floor(Date.now() / 1000) + 3600, { business_id: 'ch-1' });
    const nk = mangTendoo({ dangNhap: () => tra(200, { data: { access_token: the1h } }) });
    try { await guiTin(QUET_MOT_NGAY); await guiTin(QUET_MOT_NGAY); } finally { donSach(); }
    assert.strictEqual(nk.dangNhap, 1, 'thẻ còn gần 1 giờ mà lượt nào cũng đăng nhập lại');
    assert.ok(nk.dong.length === 2 && nk.dong.every(d => !d.loi && d.ma_cua_hang === 'ch-1'),
        JSON.stringify(nk.dong.map(d => d.loi)));
});

test('⭐⭐⭐ lượt xuất đang đợi trang bán hàng (khóa chưa đặt) -> quét vẫn nhường', async () => {
    const CauNoi = require('../chung/cauNoi');
    await caiKhachThu();
    delete NEN.kho['hdt-khoa-dang-chay'];
    let tha;
    const treo = new Promise(r => { tha = r; });
    NEN.datQuery((q) => ([].concat(q.url || []).some(m => m.endsWith('/sales/pos*')) ? treo : []));
    NEN.datTao(() => null);                  // mở tab bán hàng không được -> lượt xuất tự dừng
    const nk = mangTendoo();
    let xuat;
    try {
        xuat = guiTin({ loai: CauNoi.LOAI_TIN.TAO_HOA_DON,
                        danhSach: [{ maKH: 'c?ng', tenKH: 'Công', soTien: 1000 }] });
        await nhuongNhip();
        const kq = await guiTin(QUET_MOT_NGAY);
        assert.strictEqual(kq.boQua, 'DANG_XUAT_HOA_DON', 'chen ngang lượt xuất đang đợi trang');
        assert.strictEqual(nk.dangNhap + nk.tong, 0);
    } finally {
        tha([]);
        await xuat;
        donSach();
        delete NEN.kho['hdt-khoa-dang-chay'];
        delete NEN.kho['hdt-so-ghi-dau'];
        delete NEN.kho['hdt-ket-qua-hen-gio'];
    }
});

test('⭐⭐ "Chụp giao diện POS" không gửi vào tab phụ đọc doanh thu', async () => {
    const khongPos = (cac) => (q) => ([].concat(q.url || []).some(m => m.endsWith('/sales/pos*')) ? [] : cac);
    try {
        NEN.datQuery(khongPos([{ id: 7, url: URL_TAB_PHU }]));
        const a = await guiTin({ loai: 'hdt-chup-giao-dien' });
        assert.match(a.thongBao, /Chưa mở tab Tendoo/);

        NEN.idDaGui.length = 0;
        NEN.datQuery(khongPos([{ id: 7, url: URL_TAB_PHU }, { id: 8, url: 'https://seller-v4.tendoo.vn/orders' }]));
        await guiTin({ loai: 'hdt-chup-giao-dien' });
        assert.deepStrictEqual(NEN.idDaGui, [8]);
    } finally { NEN.datQuery(null); }
});

ghiChu('── GIAO DIỆN: lái bảng cài đặt THẬT bằng jsdom ──');

const { JSDOM } = require(process.env.HDT_JSDOM || 'jsdom');
const ChenCotKeToan = require('../sell/chenCotKeToan');

/**
 * Dựng một trang Kế toán tối giản và mở hộp cài đặt THẬT.
 *
 * ⚠️ Phải lái qua giao diện thật chứ không soi chữ trong mã: hai lỗ hổng lọt
 * lưới ngày 22/09 đều nằm ở chỗ hộp này ĐỌC và GỬI cài đặt sai đường
 * (`khach` thay vì `henGio.khach`) — bấm Lưu mà không lưu được gì, và bảng
 * thì luôn trống. Soi chữ không bắt được, lái tay mới bắt được.
 */
async function moBangCaiDat(khachDangLuu) {
    const dom = new JSDOM('<!doctype html><html><body>'
        + '<div><button>Xuất CSV</button></div></body></html>');
    const cua = dom.window;
    const daGui = [];
    cua.chrome = {
        runtime: {
            sendMessage: async (tin) => {
                daGui.push(tin);
                if (tin.loai === 'hdt-hoi-cai-dat') {
                    // Hình dạng THẬT của cài đặt: khách nằm trong henGio.khach.
                    return { henGio: { bat: true, moc: [], khach: khachDangLuu } };
                }
                if (tin.loai === 'hdt-tinh-trang-the') return { ok: true, trangThaiThe: [] };
                return { ok: true };
            },
        },
    };
    await ChenCotKeToan.moHop(cua.document);
    return { cua, tailieu: cua.document, daGui };
}

ghiChu('── "XEM BÁO CÁO" TỰ LẤY KHỚP MỐC THỜI GIAN ──');

test('⭐⭐⭐ cacNgayTrong liệt kê đúng các ngày trong khoảng', () => {
    assert.deepStrictEqual(
        ChenCotKeToan.cacNgayTrong('2026-09-20', '2026-09-23'),
        ['2026-09-20', '2026-09-21', '2026-09-22', '2026-09-23']);
    // Một ngày.
    assert.deepStrictEqual(ChenCotKeToan.cacNgayTrong('2026-09-23', '2026-09-23'),
        ['2026-09-23']);
    // Qua đầu tháng.
    assert.deepStrictEqual(ChenCotKeToan.cacNgayTrong('2026-08-31', '2026-09-01'),
        ['2026-08-31', '2026-09-01']);
    // den < tu, hoặc ngày hỏng -> rỗng, không nổ.
    assert.deepStrictEqual(ChenCotKeToan.cacNgayTrong('2026-09-23', '2026-09-20'), []);
    assert.deepStrictEqual(ChenCotKeToan.cacNgayTrong('bậy', '2026-09-20'), []);
});

/**
 * Dựng trang Kế toán có nút "Xem báo cáo" + fetch api/bang giả, rồi bấm nút.
 * Trả về mọi tin đã gửi lên nền để soi lệnh quét.
 */
function dungTrangXem({ ky = 'tuy_chon', tu = '2026-09-20', den = '2026-09-23',
                        ngayDaCo = {}, khachBat = ['c?ng'], khachHienTren = null } = {}) {
    const dom = new JSDOM('<!doctype html><html><body>'
        + '<select id="ktKy"><option value="tuy_chon" selected>Tùy chọn</option></select>'
        + `<input id="ktTuNgay" value="${tu}">`
        + `<input id="ktDenNgay" value="${den}">`
        + '<input id="ktMotNgay" value="">'
        + '<button id="ktXem">Xem báo cáo</button>'
        + '<button>Xuất CSV</button></body></html>');
    const cua = dom.window;
    const daGui = [];
    let soQuetXem = 0;
    // Hình dạng THẬT của api/bang: Sell đánh số khách bằng khach_hang_id, kèm
    // ma_khach_hang (= mã khách bên extension). Mặc định khách bật đều đang hiện.
    const hien = khachHienTren || [...new Set([...khachBat, ...Object.keys(ngayDaCo)])];
    const khachSell = hien.map((ma, i) => ({ khach_hang_id: 100 + i, ma_khach_hang: ma }));
    const dtt = {};
    for (const k of khachSell) {
        dtt[k.khach_hang_id] = { ngay_da_co: ngayDaCo[k.ma_khach_hang] || [] };
    }
    cua.fetch = async () => ({ ok: true, json: async () => ({
        thanh_cong: true,
        thoi_gian: { tu_ngay_iso: tu, den_ngay_iso: den },
        khach: khachSell,
        doanh_thu_tendoo: dtt,
    }) });
    cua.chrome = { runtime: { sendMessage: async (tin) => {
        daGui.push(tin);
        if (tin.loai === 'hdt-hoi-cai-dat') {
            return { henGio: { khach: khachBat.map(m => ({ maKH: m, batDoanhThuTendoo: true })) } };
        }
        // Tự ngắt sau 3 lượt: khi lỗi vòng lặp xuất hiện, không ngắt là tiến trình quay mãi.
        if (tin.loai === 'hdt-quet-tendoo-ngay') {
            soQuetXem++;
            return soQuetXem > 3 ? { ok: false } : { ok: true, daQuet: 1, daGui: 1 };
        }
        return { ok: true };
    } } };
    ChenCotKeToan.ganXemBaoCao(cua.document);
    return { cua, tailieu: cua.document, daGui };
}

const doiNhip = (cua, n = 40) => new Promise((giai) => {
    let i = 0;
    const b = () => (++i >= n ? giai() : cua.setTimeout(b, 0));
    cua.setTimeout(b, 0);
});

test('⭐⭐⭐ bấm "Xem báo cáo" -> quét đúng NGÀY THIẾU + hôm nay', async () => {
    // 20-23/09, khách đã có 20 và 21 -> chỉ thiếu 22, 23. themHomNay=true.
    const { cua, tailieu, daGui } = dungTrangXem({
        tu: '2026-09-20', den: '2026-09-23',
        ngayDaCo: { 'c?ng': ['2026-09-20', '2026-09-21'] } });
    tailieu.getElementById('ktXem').click();
    await doiNhip(cua);
    const quet = daGui.find(t => t.loai === 'hdt-quet-tendoo-ngay');
    assert.ok(quet, 'bấm Xem báo cáo mà không gửi lệnh quét');
    assert.deepStrictEqual(quet.ngayCanLay.sort(), ['2026-09-22', '2026-09-23'],
        'lấy lại cả ngày đã có -> dội Tendoo; hoặc bỏ sót ngày thiếu');
    assert.strictEqual(quet.themHomNay, true, 'không lấy lại hôm nay -> số hôm nay cũ');
    assert.deepStrictEqual(quet.maKH, ['c?ng']);
});

test('⭐⭐⭐ NHIỀU KHÁCH: một khách thiếu ngày thì PHẢI lấy, dù khách khác đã có', async () => {
    // ⚠️ LỖI THẬT 02/10/2026: bản trước dùng phép HỢP — ngày nào BẤT KỲ khách
    // nào có rồi là bỏ qua. c?ng có đủ 20-22, ki?n chỉ có 20 -> với phép hợp,
    // 21 và 22 bị bỏ, ki?n thiếu MÃI. Bài kiểm cũ chỉ một khách nên không bắt.
    const { cua, tailieu, daGui } = dungTrangXem({
        tu: '2026-09-20', den: '2026-09-22', khachBat: ['c?ng', 'ki?n'],
        ngayDaCo: { 'c?ng': ['2026-09-20', '2026-09-21', '2026-09-22'],
                    'ki?n': ['2026-09-20'] } });
    tailieu.getElementById('ktXem').click();
    await doiNhip(cua);
    const quet = daGui.find(t => t.loai === 'hdt-quet-tendoo-ngay');
    assert.ok(quet, 'không gửi lệnh quét');
    assert.deepStrictEqual(quet.ngayCanLay.slice().sort(), ['2026-09-21', '2026-09-22'],
        'bỏ qua ngày ki?n còn thiếu chỉ vì c?ng đã có -> ki?n thiếu số mãi');
});

test('⭐⭐⭐ NHIỀU KHÁCH: ngày MỌI khách đều đã chốt thì bỏ qua', async () => {
    const { cua, tailieu, daGui } = dungTrangXem({
        tu: '2026-09-20', den: '2026-09-21', khachBat: ['c?ng', 'ki?n'],
        ngayDaCo: { 'c?ng': ['2026-09-20', '2026-09-21'],
                    'ki?n': ['2026-09-20', '2026-09-21'] } });
    tailieu.getElementById('ktXem').click();
    await doiNhip(cua);
    const quet = daGui.find(t => t.loai === 'hdt-quet-tendoo-ngay');
    assert.deepStrictEqual(quet.ngayCanLay, [], 'cả hai đã chốt mà vẫn lấy lại -> dội Tendoo');
});

test('⭐⭐ khách BẬT nhưng đang ẨN trên báo cáo -> nút Xem không quét khách ấy', async () => {
    // Nút này phục vụ thứ đang nhìn; khách ẩn đã có quét nền lo.
    const { cua, tailieu, daGui } = dungTrangXem({
        khachBat: ['c?ng', 'ki?n'], khachHienTren: ['c?ng'] });
    tailieu.getElementById('ktXem').click();
    await doiNhip(cua);
    const quet = daGui.find(t => t.loai === 'hdt-quet-tendoo-ngay');
    assert.deepStrictEqual(quet.maKH, ['c?ng'], 'quét cả khách đang ẩn');
});

test('⭐⭐⭐ mọi ngày đã có -> vẫn quét (nhờ themHomNay lấy lại hôm nay)', async () => {
    const { cua, tailieu, daGui } = dungTrangXem({
        tu: '2026-09-22', den: '2026-09-23',
        ngayDaCo: { 'c?ng': ['2026-09-22', '2026-09-23'] } });
    tailieu.getElementById('ktXem').click();
    await doiNhip(cua);
    const quet = daGui.find(t => t.loai === 'hdt-quet-tendoo-ngay');
    assert.ok(quet, 'không gửi lệnh quét');
    assert.deepStrictEqual(quet.ngayCanLay, [], 'không có ngày thiếu mà vẫn liệt kê ngày');
    assert.strictEqual(quet.themHomNay, true, 'phải dựa themHomNay để lấy lại hôm nay');
});

test('⭐⭐⭐ KHÔNG khách nào bật -> KHÔNG gọi gì, không phiền Tendoo', async () => {
    const { cua, tailieu, daGui } = dungTrangXem({ khachBat: [] });
    tailieu.getElementById('ktXem').click();
    await doiNhip(cua);
    assert.ok(!daGui.some(t => t.loai === 'hdt-quet-tendoo-ngay'),
        'không ai bật mà vẫn quét Tendoo');
});

test('⭐⭐⭐ chỉ quét khách ĐÃ BẬT, bỏ khách tắt', async () => {
    // Có khách bật và khách tắt cùng lúc -> chỉ gửi mã khách bật lên nền.
    const dom = new JSDOM('<!doctype html><html><body>'
        + '<input id="ktTuNgay" value="2026-09-23"><input id="ktDenNgay" value="2026-09-23">'
        + '<input id="ktMotNgay" value=""><button id="ktXem">Xem</button></body></html>');
    const cua = dom.window;
    const daGui = [];
    cua.fetch = async () => ({ ok: true, json: async () => ({
        thoi_gian: { tu_ngay_iso: '2026-09-23', den_ngay_iso: '2026-09-23' },
        khach: [{ khach_hang_id: 1, ma_khach_hang: 'c?ng' }, { khach_hang_id: 2, ma_khach_hang: 'ki?n' }, { khach_hang_id: 3, ma_khach_hang: 'hoa' }],
        doanh_thu_tendoo: {} }) });
    cua.chrome = { runtime: { sendMessage: async (tin) => {
        daGui.push(tin);
        if (tin.loai === 'hdt-hoi-cai-dat') return { henGio: { khach: [
            { maKH: 'c?ng', batDoanhThuTendoo: true },
            { maKH: 'ki?n', batDoanhThuTendoo: false },   // TẮT
            { maKH: 'hoa' },                               // chưa đặt = tắt
        ] } };
        // Tự ngắt sau 3 lượt quét (chống treo khi lỗi vòng lặp xuất hiện).
        if (tin.loai === 'hdt-quet-tendoo-ngay') {
            const n = daGui.filter(t => t.loai === 'hdt-quet-tendoo-ngay').length;
            return n > 3 ? { ok: false } : { ok: true };
        }
        return { ok: true };
    } } };
    ChenCotKeToan.ganXemBaoCao(cua.document);
    cua.document.getElementById('ktXem').click();
    await doiNhip(cua);
    const quet = daGui.find(t => t.loai === 'hdt-quet-tendoo-ngay');
    assert.ok(quet, 'không gửi lệnh quét');
    assert.deepStrictEqual(quet.maKH, ['c?ng'],
        'quét cả khách chưa bật -> phiền Tendoo và đăng nhập tài khoản không cần');
});

test('⭐⭐⭐ bấm DỒN khi đang quét -> chỉ quét MỘT lần', async () => {
    // Người dùng bấm "Xem báo cáo" hai lần nhanh. Lần hai khi lần một chưa xong
    // phải bị bỏ qua, không quét chồng (dội Tendoo, đăng nhập trùng).
    let lanQuet = 0;
    let nhaQuet;
    const choQuet = new Promise((r) => { nhaQuet = r; });
    const dom = new JSDOM('<!doctype html><html><body>'
        + '<input id="ktTuNgay" value="2026-09-23"><input id="ktDenNgay" value="2026-09-23">'
        + '<input id="ktMotNgay" value=""><button id="ktXem">Xem</button></body></html>');
    const cua = dom.window;
    cua.fetch = async () => ({ ok: true, json: async () => ({
        thoi_gian: { tu_ngay_iso: '2026-09-23', den_ngay_iso: '2026-09-23' },
        khach: [{ khach_hang_id: 1, ma_khach_hang: 'c?ng' }],
        doanh_thu_tendoo: {} }) });
    cua.chrome = { runtime: { sendMessage: async (tin) => {
        if (tin.loai === 'hdt-hoi-cai-dat') return { henGio: { khach: [{ maKH: 'c?ng', batDoanhThuTendoo: true }] } };
        if (tin.loai === 'hdt-quet-tendoo-ngay') {
            lanQuet++;
            await choQuet;
            return lanQuet > 3 ? { ok: false } : { ok: true, daQuet: 1 };
        }
        return { ok: true };
    } } };
    ChenCotKeToan.ganXemBaoCao(cua.document);
    const nut = cua.document.getElementById('ktXem');
    nut.click();                       // lần 1 -> bắt đầu quét, kẹt ở choQuet
    await doiNhip(cua, 10);
    nut.click();                       // lần 2 -> phải bị dangQuet chặn
    await doiNhip(cua, 10);
    nhaQuet({});                       // thả lần 1 chạy tiếp
    await doiNhip(cua, 40);
    assert.strictEqual(lanQuet, 1,
        'bấm dồn mà quét ' + lanQuet + ' lần -> không chống bấm dồn');
});

test('⭐⭐⭐ lần bấm để LÀM MỚI (do mình) KHÔNG quét lại -> chống vòng lặp', async () => {
    let lanQuet = 0;
    const dom = new JSDOM('<!doctype html><html><body>'
        + '<input id="ktTuNgay" value="2026-09-23"><input id="ktDenNgay" value="2026-09-23">'
        + '<input id="ktMotNgay" value=""><button id="ktXem">Xem</button></body></html>');
    const cua = dom.window;
    cua.fetch = async () => ({ ok: true, json: async () => ({
        thoi_gian: { tu_ngay_iso: '2026-09-23', den_ngay_iso: '2026-09-23' },
        khach: [{ khach_hang_id: 1, ma_khach_hang: 'c?ng' }],
        doanh_thu_tendoo: {} }) });
    cua.chrome = { runtime: { sendMessage: async (tin) => {
        if (tin.loai === 'hdt-hoi-cai-dat') return { henGio: { khach: [{ maKH: 'c?ng', batDoanhThuTendoo: true }] } };
        if (tin.loai === 'hdt-quet-tendoo-ngay') {
            lanQuet++;
            // ⚠️ Tự NGẮT sau vài vòng. Khi lỗi vòng lặp xuất hiện, mỗi lần làm
            // mới lại kích một lượt quét mới — không ngắt thì tiến trình quay
            // mãi, bài kiểm vẫn đỏ nhưng phải đợi bộ gài lỗi cắt sau 2 phút
            // (ngày 02/10 đã làm cả lượt gài lỗi chạm giới hạn thời gian và bỏ
            // lại một tệp đang bị gài). Trả "hỏng" thì khiXemBaoCao dừng làm mới.
            if (lanQuet > 3) return { ok: false };
            return { ok: true, daQuet: 1 };
        }
        return { ok: true };
    } } };
    ChenCotKeToan.ganXemBaoCao(cua.document);
    cua.document.getElementById('ktXem').click();   // người dùng bấm
    await doiNhip(cua, 80);
    assert.strictEqual(lanQuet, 1,
        lanQuet === 0 ? 'không quét lần nào' : 'quét ' + lanQuet + ' lần -> vòng lặp: '
        + 'lần bấm làm-mới của chính mình lại kích hoạt quét');
});

test('⭐⭐⭐ bảng cài đặt ĐỌC được danh sách khách (không trống trơn)', async () => {
    const { tailieu } = await moBangCaiDat([
        { maKH: 'c?ng', tenKH: 'Công', batDoanhThuTendoo: true, phutLayLai: 60 },
        { maKH: 'ki?n', tenKH: 'Kiên' },
    ]);
    const hang = tailieu.querySelectorAll('#hdt-hop-dt-tendoo tbody tr[data-ma]');
    assert.strictEqual(hang.length, 2,
        'không đọc được khách -> bảng trống, người dùng không bật được cho ai');
    assert.strictEqual(hang[0].querySelector('[data-o="bat"]').checked, true,
        'khách đã bật mà ô tích không được đánh dấu');
    assert.strictEqual(hang[1].querySelector('[data-o="bat"]').checked, false);
});

test('⭐⭐⭐ bấm Lưu gửi ĐÚNG ĐƯỜNG henGio.khach, không phải khach', async () => {
    // Gửi sai đường là `caiDat.gop()` bỏ qua hoàn toàn: bấm Lưu, thấy báo
    // "Đã lưu", mà thực ra không có gì được lưu.
    const { tailieu, daGui } = await moBangCaiDat([
        { maKH: 'c?ng', tenKH: 'Công' },
    ]);
    const hang = tailieu.querySelector('#hdt-hop-dt-tendoo tr[data-ma]');
    hang.querySelector('[data-o="bat"]').checked = true;
    hang.querySelector('[data-o="phut"]').value = '45';
    tailieu.querySelector('#hdt-hop-dt-tendoo [data-viec="luu"]').click();
    for (let i = 0; i < 30; i++) await new Promise(r => setTimeout(r, 0));

    const luu = daGui.filter(t => t.loai === 'hdt-dat-cai-dat').pop();
    assert.ok(luu, 'bấm Lưu mà không gửi gì');
    assert.ok(luu.henGio && Array.isArray(luu.henGio.khach),
        'gửi sai đường: caiDat.gop() chỉ đọc henGio.khach, gửi kiểu khác là MẤT TRẮNG');
    assert.ok(!('khach' in luu), 'còn gửi kèm `khach` ở tầng ngoài — thừa và gây hiểu nhầm');
    const k = luu.henGio.khach[0];
    assert.strictEqual(k.batDoanhThuTendoo, true);
    assert.strictEqual(k.phutLayLai, '45');
    assert.strictEqual(k.maKH, 'c?ng', 'mất mã khách');
});

test('⭐⭐⭐ Lưu GIỮ NGUYÊN mọi cài đặt khác của khách', async () => {
    // Gửi thiếu một trường là chuanKhach() hiểu thành "người dùng bỏ trường
    // đó" — tức là TẮT LỊCH XUẤT HÓA ĐƠN của khách mà không ai cố ý.
    const goc = { maKH: 'c?ng', tenKH: 'Công', moc: '09:00', mocTien: '15:00',
                  soTienNgay: 5000000, batHeThong: true, batTuChon: true,
                  soNgayTuChon: 7, batDauTuChon: '2026-09-01' };
    const { tailieu, daGui } = await moBangCaiDat([goc]);
    tailieu.querySelector('#hdt-hop-dt-tendoo [data-viec="luu"]').click();
    for (let i = 0; i < 30; i++) await new Promise(r => setTimeout(r, 0));
    const k = daGui.filter(t => t.loai === 'hdt-dat-cai-dat').pop().henGio.khach[0];
    for (const truong of Object.keys(goc)) {
        assert.strictEqual(k[truong], goc[truong],
            `bấm Lưu làm mất "${truong}" -> đổi cả lịch xuất hóa đơn thuế của khách`);
    }
});

test('⭐⭐ nút được chèn cạnh "Xuất CSV", không phá bố cục', async () => {
    const dom = new JSDOM('<!doctype html><html><body>'
        + '<div id="thanh"><button>Xuất CSV</button></div></body></html>');
    const tailieu = dom.window.document;
    assert.strictEqual(ChenCotKeToan.chenNut(tailieu), true);
    const nut = tailieu.getElementById('hdt-nut-dt-tendoo');
    assert.ok(nut, 'không chèn được nút');
    assert.strictEqual(nut.parentElement.id, 'thanh');
    // Chèn hai lần không đẻ ra hai nút.
    assert.strictEqual(ChenCotKeToan.chenNut(tailieu), false);
    assert.strictEqual(tailieu.querySelectorAll('#hdt-nut-dt-tendoo').length, 1);
});

test('⭐⭐ không thấy thanh công cụ thì THÔI, không nhét bừa', async () => {
    // Sell đổi giao diện -> thà thiếu một nút còn hơn làm vỡ bảng của họ.
    const dom = new JSDOM('<!doctype html><html><body><div>trang lạ</div></body></html>');
    assert.strictEqual(ChenCotKeToan.chenNut(dom.window.document), false);
    assert.strictEqual(dom.window.document.getElementById('hdt-nut-dt-tendoo'), null);
});

ghiChu('── GIAO DIỆN (tiếp) ──');

test('⭐ con số thời gian lấy từ nhipDo, không viết cứng trong file giao diện', () => {
    // nhipDo.js là nơi giữ MỌI con số thời gian của dự án — viết cứng rải rác
    // đúng là thói quen mà file kia sinh ra để dẹp.
    const nd = require('../chung/nhipDo');
    assert.ok(Number.isInteger(nd.HAN_CHO_THANH_CONG_CU) && nd.HAN_CHO_THANH_CONG_CU > 0,
        'nhipDo chưa khai HAN_CHO_THANH_CONG_CU');
    const s = chiMa(doc('sell/chenCotKeToan.js'));
    assert.ok(s.includes('HAN_CHO_THANH_CONG_CU'),
        'file giao diện viết cứng con số thời gian thay vì lấy từ nhipDo');
});

test('⭐⭐ phiên bản đã tăng so với bản ĐÃ GIAO gần nhất', () => {
    // ⚠️ Hai lỗi của bản trước, lộ ra khi gài lỗi ngày 02/10/2026:
    //  · so với mốc cũ 2.40.0, nên quên tăng từ 2.41.0 lên 2.42.0 vẫn xanh;
    //  · so bằng CHUỖI — '2.100.0' > '2.40.0' lại ra SAI vì so từng ký tự.
    // Mốc là bản đã giao cho chủ dự án gần nhất. Mỗi lần giao bản mới thì nâng
    // mốc này lên đúng số vừa giao.
    const DA_GIAO = '2.46.1';
    const so = (v) => String(v).split('.').map(Number);
    const [a, b, c] = so(JSON.parse(doc('manifest.json')).version);
    const [x, y, z] = so(DA_GIAO);
    const lonHon = a > x || (a === x && (b > y || (b === y && c > z)));
    assert.ok(lonHon, `phiên bản chưa vượt bản đã giao ${DA_GIAO} -> Chrome không nạp bản mới`);
});

chay('DOANH THU TENDOO — đọc ngược từ Tendoo về (22/09/2026)');
