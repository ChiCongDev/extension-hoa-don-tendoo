'use strict';

// ============================================================================
//  TENDOO CHUYỂN SANG v4 — chạy thật cả lượt xuất hóa đơn qua phần nền.
//
//  ⚠️ VÌ SAO CÓ TỆP NÀY. Từ 03/12/2026 mọi lượt đều chết với cùng một câu:
//      «Tab Tendoo KHÔNG TRẢ LỜI kể cả sau khi đã tải lại tab … Tab đang ở một
//       trang khác (https://id-v4.tendoo.vn/vi/signin?…)»
//  Tendoo đẩy phiên đang đăng nhập ở seller-v3 sang seller-v4, mà extension chỉ
//  biết v3: manifest không chèn mã vào v4, phép so địa chỉ cũng chỉ nhận v3.
//
//  Bài kiểm từng hàm không bắt được, vì hàm nào cũng đúng trong thế giới v3 của
//  nó. Nên ở đây dựng một Tendoo giả CÓ HAI THẾ HỆ, và một Chrome giả chỉ giao
//  tin tới trang mà MANIFEST THẬT có chèn mã — quên khai một tên miền là đỏ.
// ============================================================================

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { test, ghiChu, chay } = require('./chay');

const GOC = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(GOC, 'manifest.json'), 'utf8'));

// Rút ngắn hạn chờ TRƯỚC khi nạp phần nền — các module đọc số ngay lúc nạp.
Object.assign(require('../chung/nhipDo'), {
    HAN_DOI_TRANG: 150, NHIN_TAB: 1,
    HAN_DOC_DANH_TINH: 60, NHIN_DANH_TINH: 5, HAN_DOC_TRUOC_KHI_DOI: 20,
});
// Cầu nối chờ từng giây cho tab tải xong; ở đây không có gì để chờ thật.
const henThat = globalThis.setTimeout;
globalThis.setTimeout = (ham, ms, ...a) => henThat(ham, Math.min(Number(ms) || 0, 5), ...a);

// ── Khách giả ───────────────────────────────────────────────────────────────
const SDT = { PA: '0900000001', TB: '0900000002' };
const CUA_HANG = {
    PA: '2c683a17-09ab-4655-8dbf-50ca8105373c',
    TB: '9f1c0b22-1111-2222-3333-444455556666',
};
const maTheoSdt = (sdt) => Object.keys(SDT).find(ma => SDT[ma] === sdt);
/** Thẻ ra vào giả, còn hạn 20 ngày — kho thẻ không nhận thẻ không đọc được hạn. */
const THE_GIA = 'dau.' + Buffer.from(JSON.stringify({
    exp: Math.floor(Date.now() / 1000) + 20 * 86400 })).toString('base64url') + '.chuky';

// ── Tendoo giả ──────────────────────────────────────────────────────────────
//
// Mỗi thế hệ một phiên RIÊNG: khác tên miền thì khác localStorage, nên đăng nhập
// ở v3 không hề làm v4 có phiên. Đó chính là chỗ gây ra lỗi.
const SAN = {};

const theHe = (url) => (/^https:\/\/(?:seller|id)-(v\d+)\.tendoo\.vn\//.exec(url) || [])[1] || null;

/** Trình duyệt mở `url` trong `tab`: chưa có phiên thì bị đá sang trang đăng nhập. */
function moTrongTab(tab, url) {
    const v = theHe(url);
    tab.choChuyen = null;
    if (!v || url.startsWith(`https://id-${v}.`)) { tab.url = url; return; }
    if (!SAN.phien[v]) {
        tab.url = `https://id-${v}.tendoo.vn/vi/signin?callback=${encodeURIComponent(url)}`;
        return;
    }
    tab.url = url;
    // Có phiên: trang bán hàng HIỆN RA một lúc rồi mới bị đẩy sang thế hệ kia —
    // đủ lâu để trả lời "sẵn sàng", đúng như lượt hỏng thật.
    const sang = SAN.day(v);
    if (sang) tab.choChuyen = { conTin: SAN.nhip, toi: `https://seller-${sang}.tendoo.vn/sales/pos` };
}

/** Mỗi lần nhìn/gửi tin là một nhịp trôi qua; hết nhịp thì cú đẩy xảy ra. */
function troiMotNhip(tab) {
    for (let i = 0; i < 5 && tab.choChuyen && tab.choChuyen.conTin-- <= 0; i++) {
        moTrongTab(tab, tab.choChuyen.toi);
        if (tab.choChuyen) tab.choChuyen.conTin = 0;
    }
}

function moTabMoi(url, them = {}) {
    const tab = { id: ++SAN.soTab, status: 'complete', active: false, ...them };
    moTrongTab(tab, url);
    SAN.tabs.set(tab.id, tab);
    return tab;
}

/** Trang (có mã của mình) trả lời một tin. `js` = những file manifest chèn vào. */
function trangTraLoi(tab, tin, js) {
    const v = theHe(tab.url);
    if (js.includes('tendoo/dangNhap.js') && tin.loai === 'hdt-dang-nhap') {
        SAN.daDangNhap.push(`${v}:${maTheoSdt(tin.tenDangNhap)}`);
        SAN.phien[v] = maTheoSdt(tin.tenDangNhap);
        // v3 quay về trang bán hàng; v4 thả ở /todo (nhìn thấy thật 07/12/2026).
        moTrongTab(tab, `https://seller-${v}.tendoo.vn/${v === 'v3' ? 'sales/pos' : 'todo'}`);
        return { ok: true };
    }
    if (!js.includes('tendoo/nhanLenh.js')) return undefined;

    const duong = new URL(tab.url).pathname;
    const laPos = /^\/sales\/pos\/?$/.test(duong);
    switch (tin.loai) {
        case 'hdt-hoi-san-sang':
            return { sanSang: laPos, thieu: laPos ? [] : ['dang-o-trang-khac:' + duong],
                     gioTrong: true, soDongGio: 0 };
        case 'hdt-xoa-trang-thai':
            SAN.phien[v] = null;
            return { ok: true, daXoa: ['@access_token'] };
        case 'hdt-lay-danh-tinh':
            return { maCuaHang: SAN.cuaHang[SAN.phien[v]] || '' };
        case 'hdt-nhat-the':
            return { ok: true, the: THE_GIA, maCuaHang: SAN.cuaHang[SAN.phien[v]], theHe: v };
        case 'hdt-chup-giao-dien':
            return { ok: true, chu: duong };
        case 'hdt-xu-ly-khach':
            SAN.daXuLy.push({ maKH: tin.lenh.maKH, url: tab.url,
                              cuaHang: SAN.cuaHang[SAN.phien[v]] });
            return { ok: true, ketQua: { tong: tin.lenh.soTien } };
        default:
            return undefined;
    }
}

// ── Chrome giả ──────────────────────────────────────────────────────────────
const KHO = {};
const NGHE = {};

const khopMau = (mau, url) => new RegExp('^' + mau.split('*')
    .map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$').test(url);

function tabCo(id) {
    const tab = SAN.tabs.get(id);
    if (!tab) throw new Error('No tab with id: ' + id);
    return tab;
}

globalThis.self = globalThis;
globalThis.importScripts = (...tep) => { for (const t of tep) require(path.join(GOC, t)); };
globalThis.fetch = async (url) => { throw new Error('bài kiểm không được gọi mạng: ' + url); };
globalThis.chrome = {
    storage: { local: {
        async get(k) { const r = {}; for (const x of [].concat(k)) if (x in KHO) r[x] = KHO[x]; return r; },
        async set(o) { Object.assign(KHO, o); },
        async remove(k) { for (const x of [].concat(k)) delete KHO[x]; },
    } },
    alarms: { create: () => {}, clear: async () => {}, clearAll: async () => {},
              getAll: async () => [], onAlarm: { addListener: () => {} } },
    tabs: {
        query: async ({ url } = {}) => {
            const mau = [].concat(url || []);
            return [...SAN.tabs.values()]
                .filter(t => !mau.length || mau.some(m => khopMau(m, t.url)))
                .map(t => ({ ...t }));
        },
        create: async ({ url, active }) => ({ ...moTabMoi(url, { active: !!active }) }),
        remove: async (id) => { SAN.tabs.delete(id); },
        get: async (id) => {
            const t = tabCo(id);
            troiMotNhip(t);
            if (t.url.endsWith('/todo')) SAN.nhinTodo++;
            return { ...t };
        },
        update: async (id, { url }) => { moTrongTab(tabCo(id), url); },
        reload: async (id) => { const t = tabCo(id); moTrongTab(t, t.url); },
        sendMessage: async (id, tin) => {
            const tab = tabCo(id);
            troiMotNhip(tab);
            if (tin.loai === 'hdt-lay-danh-tinh') SAN.hoiCuaHangO.add(new URL(tab.url).host);
            // ⚠️ Đúng luật Chrome: trang KHÔNG được manifest chèn mã thì gửi gì
            // cũng không ai nghe — nguyên văn câu trong tin báo lỗi 03/12.
            const nhom = manifest.content_scripts.find(c => c.matches.some(m => khopMau(m, tab.url)));
            if (!nhom) throw new Error('Could not establish connection. Receiving end does not exist.');
            return trangTraLoi(tab, tin, nhom.js);
        },
    },
    runtime: { onStartup: { addListener: () => {} }, onInstalled: { addListener: () => {} },
               onMessage: { addListener: (f) => { NGHE.tin = f; } },
               getManifest: () => ({ version: 'thu' }) },
    action: { setBadgeText: () => {}, setBadgeBackgroundColor: () => {}, setTitle: () => {} },
};
require(path.join(GOC, 'background.js'));

/**
 * Dựng lại sân khấu cho một bài.
 * @param {object} o
 * @param {{v3?:string, v4?:string}} [o.phien] khách đang có phiên ở mỗi thế hệ
 * @param {(v:string)=>string|null} [o.day]    Tendoo đẩy phiên của thế hệ này sang đâu
 * @param {number} [o.nhip]                    trang đứng yên mấy nhịp rồi mới bị đẩy
 * @param {string[]} [o.tabSan]                tab người dùng mở sẵn
 * @param {object} [o.cuaHang]                 ghi đè: đăng nhập khách này ra cửa hàng nào
 */
async function dungSan({ phien = {}, day, nhip = 2, tabSan = [], cuaHang = {} } = {}) {
    Object.assign(SAN, {
        tabs: new Map(), soTab: 100, nhip,
        phien: { v3: null, v4: null, ...phien },
        day: day || ((v) => (v === 'v3' ? 'v4' : null)),
        cuaHang: { ...CUA_HANG, ...cuaHang },
        daDangNhap: [], daXuLy: [], nhinTodo: 0, hoiCuaHangO: new Set(),
    });
    for (const k of Object.keys(KHO)) delete KHO[k];
    const K = require('../chung/khoMatKhau');
    const kho = await K.taoKho();
    const { khoa } = await K.moKho(kho);
    for (const ma of Object.keys(SDT)) {
        await K.ghiKhach(kho, khoa, ma, {
            maCuaHang: CUA_HANG[ma], tenDangNhap: SDT[ma], matKhau: 'mk-' + ma });
    }
    KHO['hdt-kho-tai-khoan'] = kho;
    for (const u of tabSan) moTabMoi(u);
}

/** Bấm "Tạo hóa đơn" cho các khách, đợi cả lượt xong. */
const chayLuot = (...dsMa) => new Promise((xong) => NGHE.tin({
    loai: 'hdt-tao-hoa-don',
    danhSach: dsMa.map(ma => ({ maKH: ma, tenKH: ma, soTien: 1000000 })),
}, {}, xong));

const lyDo = (kq) => (kq.loi || []).map(l => `${l.maLoi}: ${l.thongBao}`).join(' | ')
    || kq.thongBao || JSON.stringify(kq);

function phaiXong(kq, so = 1) {
    assert.strictEqual((kq.xong || []).length, so, 'KHÔNG ra được hóa đơn — ' + lyDo(kq));
}

// ════════════════════════════════════════════════════════════════════════════
ghiChu('— ⭐ Ca hỏng thật 03–04/12/2026: PA, Thùy Dương S3, Bích Ngọc S1 —');

test('⭐⭐⭐ phiên v3 còn, v4 chưa có, chưa mở tab nào → hóa đơn PHẢI RA', async () => {
    await dungSan({ phien: { v3: 'TB' } });
    phaiXong(await chayLuot('PA'));
    assert.deepStrictEqual(SAN.daXuLy.map(x => x.cuaHang), [CUA_HANG.PA], 'ra nhầm cửa hàng');
});

test('⭐⭐⭐ tab v3 mở sẵn bị Tendoo đẩy sang v4 GIỮA LƯỢT → vẫn phải ra', async () => {
    await dungSan({ phien: { v3: 'TB' }, tabSan: ['https://seller-v3.tendoo.vn/sales/pos'] });
    phaiXong(await chayLuot('PA'));
    assert.deepStrictEqual(SAN.daXuLy.map(x => x.cuaHang), [CUA_HANG.PA], 'ra nhầm cửa hàng');
});

test('⭐⭐⭐ chưa đăng nhập ở đâu cả → tự đăng nhập rồi chạy, không bắt người dùng F5', async () => {
    // Tab vừa mở bị đá ngay sang trang đăng nhập: không trả lời "sẵn sàng" lần
    // nào. Bản cũ hỏi đủ 40 lần rồi bảo "hãy F5" — F5 bao nhiêu cũng thế.
    await dungSan();
    phaiXong(await chayLuot('PA'));
    assert.deepStrictEqual(SAN.daDangNhap, ['v4:PA'], 'đăng nhập thừa hoặc sai chỗ');
});

ghiChu('— Chạy trên v4 —');

test('⭐⭐ v4 đang mở ĐÚNG cửa hàng → không đăng nhập lại lần nào', async () => {
    await dungSan({ phien: { v4: 'PA' } });
    phaiXong(await chayLuot('PA'));
    assert.deepStrictEqual(SAN.daDangNhap, []);
    assert.strictEqual(SAN.daXuLy[0].url, 'https://seller-v4.tendoo.vn/sales/pos');
});

test('⭐⭐⭐ hai khách hai cửa hàng → MỖI KHÁCH đúng cửa hàng của mình', async () => {
    await dungSan({ phien: { v4: 'TB' } });
    phaiXong(await chayLuot('PA', 'TB'), 2);
    assert.deepStrictEqual(SAN.daXuLy.map(x => [x.maKH, x.cuaHang]),
        [['PA', CUA_HANG.PA], ['TB', CUA_HANG.TB]]);
});

test('⭐⭐ đăng nhập xong v4 thả ở /todo → mở thẳng trang bán hàng, KHÔNG ngồi chờ hết hạn', async () => {
    // Chờ hết hạn rồi mới tự mở thì vẫn xong, nhưng mỗi lần đổi tài khoản mất
    // thêm 45 giây — hai mốc hẹn giờ cách nhau 5 phút là tràn sang nhau.
    await dungSan();
    phaiXong(await chayLuot('PA'));
    // Đếm số lần nhìn chứ không đo giây: máy chậm thì đồng hồ nói dối.
    assert.ok(SAN.nhinTodo >= 1 && SAN.nhinTodo <= 2,
        `nhìn /todo ${SAN.nhinTodo} lần — đã ngồi chờ hết hạn ở đó`);
});

test('⭐⭐ thẻ nhặt lúc chạy trên v4 được ghi là của v4 — để hỏi doanh thu đúng API', async () => {
    await dungSan({ phien: { v4: 'PA' } });
    phaiXong(await chayLuot('PA'));
    for (let i = 0; i < 20 && !KHO['hdt-kho-the']; i++) await new Promise(r => setTimeout(r, 1));
    assert.strictEqual(KHO['hdt-kho-the'].the.PA.theHe, 'v4');
});

test('⭐ nút "Chụp giao diện POS" chụp được v4 — cách duy nhất để xem v4 khác gì', async () => {
    const chup = () => new Promise(xong => NGHE.tin({ loai: 'hdt-chup-giao-dien' }, {}, xong));
    const [todo, pos] = ['todo', 'sales/pos'].map(d => 'https://seller-v4.tendoo.vn/' + d);
    await dungSan({ phien: { v4: 'PA' }, tabSan: [todo, pos] });
    assert.strictEqual((await chup()).chu, '/sales/pos', 'phải ưu tiên trang bán hàng');
    await dungSan({ phien: { v4: 'PA' }, tabSan: [todo] });
    assert.strictEqual((await chup()).chu, '/todo');
    await dungSan();
    assert.match((await chup()).thongBao, /Chưa mở tab Tendoo nào/);
});

ghiChu('— Không giả định mọi tài khoản đã sang v4 —');

test('⭐⭐ Tendoo trả tài khoản VỀ v3 → đi theo, vẫn ra đúng cửa hàng', async () => {
    await dungSan({ day: (v) => (v === 'v4' ? 'v3' : null) });
    phaiXong(await chayLuot('PA'));
    assert.deepStrictEqual(SAN.daXuLy.map(x => [x.url, x.cuaHang]),
        [['https://seller-v3.tendoo.vn/sales/pos', CUA_HANG.PA]]);
});

test('⭐ bị đẩy NGAY sau khi đăng nhập → làm lại luôn, không ngồi hỏi trang không ai trả lời', async () => {
    await dungSan({ day: (v) => (v === 'v4' ? 'v3' : null), nhip: 0 });
    phaiXong(await chayLuot('PA'));
    assert.deepStrictEqual(SAN.daDangNhap, ['v4:PA', 'v3:PA']);
    assert.ok(!SAN.hoiCuaHangO.has('id-v3.tendoo.vn'),
        'hỏi cửa hàng ở trang đăng nhập — mất trọn hạn chờ danh tính');
});

test('⭐⭐⭐ Tendoo để yên ở v3, mà v4 còn phiên khách KHÁC → đổi tài khoản ngay trên v3', async () => {
    // Xóa phiên ở v3 rồi lại mở trang v4 thì gặp phiên cũ của v4: không bao giờ
    // tới được trang đăng nhập.
    await dungSan({ phien: { v3: 'TB', v4: 'TB' }, day: () => null,
                    tabSan: ['https://seller-v3.tendoo.vn/sales/pos'] });
    phaiXong(await chayLuot('PA'));
    assert.deepStrictEqual(SAN.daDangNhap, ['v3:PA']);
    assert.deepStrictEqual(SAN.daXuLy.map(x => x.cuaHang), [CUA_HANG.PA]);
});

test('⭐⭐⭐ bị đẩy sang thế hệ kia, nơi đó còn phiên khách KHÁC → vẫn ra ĐÚNG khách', async () => {
    await dungSan({ phien: { v3: 'TB', v4: 'TB' },
                    tabSan: ['https://seller-v3.tendoo.vn/sales/pos'] });
    phaiXong(await chayLuot('PA'));
    assert.deepStrictEqual(SAN.daXuLy.map(x => x.cuaHang), [CUA_HANG.PA]);
});

test('⭐⭐ Tendoo đẩy qua đẩy lại mãi → DỪNG, không đăng nhập vòng vòng', async () => {
    await dungSan({ day: (v) => (v === 'v3' ? 'v4' : 'v3') });
    const kq = await chayLuot('PA');
    assert.match(lyDo(kq), /qua lại giữa hai phiên bản/, 'dừng vì lý do khác');
    assert.ok(SAN.daDangNhap.length <= 2, 'đăng nhập lặp: ' + SAN.daDangNhap.join(', '));
    assert.deepStrictEqual(SAN.daXuLy, [], 'đứng chưa vững mà đã gửi lệnh xuất hóa đơn');
});

ghiChu('— ⛔ Chốt an toàn không được lỏng đi —');

test('⭐⭐⭐ v4 vào ra CỬA HÀNG KHÁC khai báo → DỪNG, không gửi lệnh nào', async () => {
    await dungSan({ cuaHang: { PA: CUA_HANG.TB } });
    const kq = await chayLuot('PA');
    assert.strictEqual(kq.ly_do, 'SAI_TAI_KHOAN', lyDo(kq));
    assert.deepStrictEqual(SAN.daXuLy, []);
});

test('⭐⭐ Tendoo lên v5 (chưa ai kiểm) → DỪNG và nói thẳng là phải cập nhật extension', async () => {
    await dungSan({ phien: { v4: 'TB' }, day: (v) => (v === 'v5' ? null : 'v5') });
    const kq = await chayLuot('PA');
    assert.deepStrictEqual(SAN.daXuLy, []);
    assert.match(lyDo(kq), /v5\.tendoo\.vn/, 'không nêu địa chỉ lạ');
    assert.match(lyDo(kq), /cập nhật/i, 'không nói phải cập nhật extension: ' + lyDo(kq));
});

test('⭐⭐ khách CHƯA KHAI BÁO lúc tab còn ở trang đăng nhập → báo đúng bệnh, không TREO', async () => {
    // Không chặn ở đây thì lệnh gửi vào trang đăng nhập, không ai trả lời, và bị
    // coi là "không rõ đã phát hành chưa" — treo oan một khách chưa hề đụng tới.
    await dungSan();
    const kq = await chayLuot('la-hoac');
    assert.deepStrictEqual((kq.loi || []).map(l => l.maLoi), ['CHUA_KHAI_BAO'], lyDo(kq));
    assert.ok(!(kq.treo || []).length, 'treo oan');
});

chay('TENDOO v4 — chạy thật cả lượt xuất hóa đơn');
