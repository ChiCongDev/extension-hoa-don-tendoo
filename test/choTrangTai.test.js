'use strict';

// Trang bán hàng chậm mở, tab bị Chrome cho ngủ, và hai lượt chồng nhau.
//
// Ngày 28–29/12/2026 mọi lượt hẹn giờ báo "Tab Tendoo chưa sẵn sàng… BẤM F5": máy tự
// mở trang, đợi đúng 40 giây rồi bỏ cả lượt, còn câu F5 thì chỉ sai chỗ.

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { test, ghiChu, chay } = require('./chay');
const CauNoi = require('../chung/cauNoi');
const SoGhiDau = require('../chung/soGhiDau');
const HangDoi = require('../chung/hangDoi');
const NhipDo = require('../chung/nhipDo');

const { LY_DO, LOAI_TIN } = CauNoi;
const URL_POS = 'https://seller-v4.tendoo.vn/sales/pos';

function luuTruTam() {
    let o = null;
    return { async doc() { return o ? JSON.parse(JSON.stringify(o)) : null; },
             async ghi(x) { o = x ? JSON.parse(JSON.stringify(x)) : null; } };
}

/**
 * Trang bán hàng giả, đếm giờ bằng số lần máy nghỉ (mỗi lần nghỉ = 1 giây).
 *  - `taiXongSau`   giây thứ mấy Chrome báo tải xong
 *  - `traLoiSau`    giây thứ mấy code của mình bắt đầu trả lời
 *  - `tabCoSan`     tab người dùng đã để sẵn (null = máy phải tự mở)
 */
async function dung({ taiXongSau = 0, traLoiSau = taiXongSau, tabCoSan = null,
                      url = URL_POS, title = 'Tendoo', dongOGiay = Infinity,
                      coChayChung, nghiThem, truocMoiKhach, urlTab,
                      nemKhiHoi = false, moiCauNoi = {} } = {}) {
    const so = SoGhiDau.taoSo(moiCauNoi.luuSo || luuTruTam());
    await so.nap();
    const hangDoi = HangDoi.taoHangDoi({
        so, khoaLuuTru: moiCauNoi.khoa || luuTruTam(), mayId: moiCauNoi.mayId || 'may-test',
        tuyChon: { nguNghi: async () => {}, ngauNhien: () => 0 },
    });
    const dem = { giay: 0, hoi: 0, daMo: 0, daDong: [], daDanhThuc: [], lenh: [], cuaSoGiay: [] };
    let gocGiay = 0;
    const cn = CauNoi.taoCauNoi({
        so, hangDoi, coChayChung, truocMoiKhach,
        nghi: async (ms) => {
            if (ms === 1000) dem.giay++;
            if (nghiThem) await nghiThem(dem.giay);
        },
        docUrlTab: async () => (urlTab === undefined ? url : urlTab),
        timTabTendoo: async () => (tabCoSan ? { id: 7, url, ...tabCoSan } : null),
        moTab: async () => { dem.daMo++; return { id: 99 }; },
        dongTab: async (id) => { dem.daDong.push(id); },
        danhThucTab: async (id) => { dem.daDanhThuc.push(id); gocGiay = dem.giay; },
        xemTab: async () => (dem.giay >= dongOGiay ? null
            : { status: dem.giay - gocGiay < taiXongSau ? 'loading' : 'complete', url, title }),
        guiToiTab: async (tabId, tin) => {
            if (tin.loai === LOAI_TIN.HOI_SAN_SANG) {
                if (nemKhiHoi) throw new Error('hỏng giữa chừng');
                dem.hoi++;
                if (dem.giay - gocGiay >= traLoiSau && dem.giay < dongOGiay) {
                    return { sanSang: true, thieu: [], gioTrong: true, soDongGio: 0 };
                }
                return { __loiGui: 'Could not establish connection. Receiving end does not exist.' };
            }
            dem.lenh.push({ tabId, lenh: tin.lenh });
            return { ok: true, ketQua: { tong: tin.lenh.soTien, lech: 0, soCai: 1, soLoai: 1 } };
        },
    });
    return { cn, dem };
}

const khach = (ma = 'S3', tien = 3000000) => ({ maKH: ma, tenKH: ma, soTien: tien });
const NGU = { discarded: true, status: 'unloaded' };

ghiChu('— Trang tải chậm —');

test('⭐ máy tự mở, trang tải 90 giây mới xong → đợi rồi xuất bình thường', async () => {
    const { cn, dem } = await dung({ taiXongSau: 90 });
    const kq = await cn.taoHoaDon([khach()]);
    assert.strictEqual(kq.dung, false, kq.thongBao);
    assert.strictEqual(dem.lenh.length, 1, 'phải gửi đúng một lệnh');
    assert.strictEqual(dem.giay, 90, 'phải đợi đúng tới lúc trang xong rồi đi ngay');
    assert.deepStrictEqual(dem.daDong, [99], 'tab máy mở thì máy đóng');
});

test('⭐ tải xong rồi code mới vào muộn vài nhịp → vẫn nhận', async () => {
    const { cn, dem } = await dung({ taiXongSau: 60, traLoiSau: 63 });
    const kq = await cn.taoHoaDon([khach()]);
    assert.strictEqual(kq.dung, false, kq.thongBao);
    assert.strictEqual(dem.giay, 63);
});

test('⭐ tải mãi không xong → bỏ cuộc ở đúng 180 giây, không gửi lệnh nào', async () => {
    const { cn, dem } = await dung({ taiXongSau: 100000 });
    const kq = await cn.taoHoaDon([khach()]);
    assert.strictEqual(kq.ly_do, LY_DO.TAB_CHUA_SAN_SANG);
    assert.strictEqual(dem.giay, NhipDo.GIAY_CHO_TRANG_CON_TAI);
    assert.strictEqual(dem.lenh.length, 0);
    assert.match(kq.thongBao, /Đợi 180 giây trang vẫn chưa tải xong/);
    assert.match(kq.thongBao, /seller-v4\.tendoo\.vn\/sales\/pos/);
    assert.match(kq.thongBao, /Chưa phát hành hóa đơn nào/);
    assert.ok(!kq.thongBao.includes('F5'), 'bấm F5 không giúp gì ở đây: ' + kq.thongBao);
    assert.deepStrictEqual(dem.daDong, [99]);
});

test('trang đã đứng yên mà câm → vẫn hỏi đúng 40 lần như cũ', async () => {
    const { cn, dem } = await dung({ traLoiSau: 100000 });
    const kq = await cn.taoHoaDon([khach()]);
    assert.strictEqual(dem.hoi, 40);
    assert.match(kq.thongBao, /Máy tự mở trang bán hàng Tendoo nhưng không dùng được/);
    assert.match(kq.thongBao, /tiêu đề "Tendoo"/);
    assert.ok(!kq.thongBao.includes('F5'), kq.thongBao);
});

test('⛔ tin báo KHÔNG mang theo phần sau dấu ? của địa chỉ', async () => {
    const { cn } = await dung({
        traLoiSau: 100000,
        url: 'https://seller.tendoo.vn/callback?step=success&code=BIMAT123#token=BIMAT456',
    });
    const kq = await cn.taoHoaDon([khach()]);
    assert.match(kq.thongBao, /Tab đang ở seller\.tendoo\.vn\/callback,/);
    assert.ok(!/BIMAT|code=|token=/.test(kq.thongBao), 'lộ mã đăng nhập: ' + kq.thongBao);
});

test('bị đá về trang đăng nhập lúc còn đang tải → đi đăng nhập ngay, không ngồi đợi', async () => {
    const { cn, dem } = await dung({
        taiXongSau: 100000, traLoiSau: 100000, truocMoiKhach: async () => ({ ok: true }),
        urlTab: 'https://id-v4.tendoo.vn/vi/signin',
    });
    await cn.taoHoaDon([khach()]);
    assert.strictEqual(dem.giay, 0);
    assert.strictEqual(dem.lenh.length, 1);
});

test('tab bị đóng giữa chừng → nói đúng là đã đóng', async () => {
    const { cn } = await dung({ taiXongSau: 100000, dongOGiay: 5 });
    const kq = await cn.taoHoaDon([khach()]);
    assert.match(kq.thongBao, /Tab đã bị đóng giữa chừng/);
});

ghiChu('— Tab người dùng để sẵn —');

test('⭐ đứng yên mà câm (tab giữ code cũ) → hỏi MỘT lần, câu F5 giữ nguyên', async () => {
    const { cn, dem } = await dung({ tabCoSan: { status: 'complete' }, traLoiSau: 100000 });
    const kq = await cn.taoHoaDon([khach()]);
    assert.strictEqual(dem.hoi, 1);
    assert.strictEqual(dem.giay, 0);
    assert.match(kq.thongBao, /BẤM F5 TRÊN TAB TENDOO/);
    assert.deepStrictEqual(dem.daDong, [], 'đóng mất tab của người dùng');
});

test('đang tải dở → đợi nó xong rồi dùng, không đóng', async () => {
    const { cn, dem } = await dung({ tabCoSan: { status: 'loading' }, taiXongSau: 20 });
    const kq = await cn.taoHoaDon([khach()]);
    assert.strictEqual(kq.dung, false, kq.thongBao);
    assert.strictEqual(dem.giay, 20);
    assert.strictEqual(dem.daMo, 0);
    assert.deepStrictEqual(dem.daDong, []);
    assert.deepStrictEqual(dem.daDanhThuc, [], 'tab đang tải thì không tải lại');
});

test('đang tải dở mà tải mãi → 180 giây, câu nói rõ, không bảo F5', async () => {
    const { cn, dem } = await dung({ tabCoSan: { status: 'loading' }, taiXongSau: 100000 });
    const kq = await cn.taoHoaDon([khach()]);
    assert.strictEqual(dem.giay, 180);
    assert.match(kq.thongBao, /^Tab Tendoo đang mở nhưng không dùng được/);
    assert.ok(!kq.thongBao.includes('F5'), kq.thongBao);
});

ghiChu('— Tab bị Chrome cho ngủ —');

test('⭐ tải lại đúng một lần, đợi, xuất, KHÔNG đóng tab', async () => {
    const { cn, dem } = await dung({ tabCoSan: NGU, taiXongSau: 6 });
    const kq = await cn.taoHoaDon([khach()]);
    assert.strictEqual(kq.dung, false, kq.thongBao);
    assert.deepStrictEqual(dem.daDanhThuc, [7]);
    assert.strictEqual(dem.lenh[0].tabId, 7);
    assert.strictEqual(dem.daMo, 0, 'mở thêm tab thứ hai');
    assert.deepStrictEqual(dem.daDong, []);
});

test('tab chưa được nạp (Chrome vừa mở lại) cũng tải lại', async () => {
    const { cn, dem } = await dung({ tabCoSan: { discarded: false, status: 'unloaded' }, taiXongSau: 3 });
    const kq = await cn.taoHoaDon([khach()]);
    assert.strictEqual(kq.dung, false, kq.thongBao);
    assert.deepStrictEqual(dem.daDanhThuc, [7]);
});

test('tải lại rồi vẫn câm → nói là máy đã tải lại, không bảo F5', async () => {
    const { cn, dem } = await dung({ tabCoSan: NGU, traLoiSau: 100000 });
    const kq = await cn.taoHoaDon([khach()]);
    assert.strictEqual(dem.hoi, 40);
    assert.match(kq.thongBao, /^Tab Tendoo bị Chrome cho ngủ, máy đã tải lại/);
    assert.ok(!kq.thongBao.includes('F5'), kq.thongBao);
    assert.deepStrictEqual(dem.daDong, []);
});

ghiChu('— ⛔ Hai lượt không được dùng chung tab —');

test('⭐ lượt thứ hai trong lúc lượt đầu còn chờ → bị từ chối, không đụng tab nào', async () => {
    const coChayChung = { den: 0, cua: null };
    let mo;
    const chot = new Promise((r) => { mo = r; });
    let dangCho;
    const daVaoCho = new Promise((r) => { dangCho = r; });
    const a = await dung({ coChayChung, taiXongSau: 30,
                           nghiThem: async (g) => { if (g === 10) { dangCho(); await chot; } } });
    const b = await dung({ coChayChung });
    const chayA = a.cn.taoHoaDon([khach('A')]);
    await daVaoCho;

    const kqB = await b.cn.taoHoaDon([khach('B')]);
    assert.strictEqual(kqB.ly_do, LY_DO.DANG_CHAY);
    assert.strictEqual(b.dem.daMo + b.dem.hoi + b.dem.lenh.length, 0, 'lượt sau đã đụng Tendoo');

    mo();
    const kqA = await chayA;
    assert.strictEqual(kqA.dung, false, kqA.thongBao);
    assert.strictEqual(a.dem.lenh.length, 1);

    const c = await dung({ coChayChung });
    const kqC = await c.cn.taoHoaDon([khach('C')]);
    assert.strictEqual(kqC.dung, false, 'cờ không được trả: ' + kqC.thongBao);
});

test('lượt nổ giữa chừng vẫn trả cờ', async () => {
    const coChayChung = { den: 0, cua: null };
    const a = await dung({ coChayChung, nemKhiHoi: true });
    await assert.rejects(a.cn.taoHoaDon([khach()]), /hỏng giữa chừng/);
    assert.strictEqual(coChayChung.den, 0);
});

test('⭐ lượt treo cứng: cờ hết hạn thì lượt sau chạy được, lượt treo không gỡ cờ hộ', async () => {
    const coChayChung = { den: 0, cua: null };
    let moA;
    const chotA = new Promise((r) => { moA = r; });
    let aDaTreo;
    const aTreo = new Promise((r) => { aDaTreo = r; });
    const a = await dung({ coChayChung, taiXongSau: 30,
                           nghiThem: async (g) => { if (g === 2) { aDaTreo(); await chotA; } } });
    const chayA = a.cn.taoHoaDon([khach('A')]);
    await aTreo;
    assert.ok(coChayChung.den > Date.now() + 4 * 60 * 1000, 'hạn cờ quá ngắn');
    coChayChung.den = Date.now() - 1;               // đã quá năm phút

    let moB;
    const chotB = new Promise((r) => { moB = r; });
    let bDaCho;
    const bCho = new Promise((r) => { bDaCho = r; });
    const b = await dung({ coChayChung, taiXongSau: 30,
                           nghiThem: async (g) => { if (g === 2) { bDaCho(); await chotB; } } });
    const chayB = b.cn.taoHoaDon([khach('B')]);
    await bCho;
    const coCuaB = coChayChung.cua;

    moA();
    await chayA;
    assert.strictEqual(coChayChung.cua, coCuaB, 'lượt cũ đã gỡ cờ của lượt mới');
    assert.ok(coChayChung.den > Date.now());
    moB();
    assert.strictEqual((await chayB).dung, false);
    assert.strictEqual(coChayChung.den, 0);
});

ghiChu('— Tiến trình nền phải nối đủ —');

test('background.js truyền cờ chung, xemTab và danhThucTab cho cầu nối', () => {
    const ma = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
    assert.match(ma, /^const coChayChung = \{ den: 0, cua: null \};/m, 'cờ phải nằm NGOÀI dungCauNoi');
    const doan = ma.slice(ma.indexOf('HDT_CauNoi.taoCauNoi({'));
    for (const ten of [/\bcoChayChung,/, /\bxemTab:/, /\bdanhThucTab:/]) assert.match(doan, ten);
});

chay('TRANG TẢI CHẬM · TAB NGỦ · HAI LƯỢT CHỒNG NHAU');
