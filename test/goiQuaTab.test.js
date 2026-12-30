'use strict';

// ============================================================================
//  ĐỌC DOANH THU QUA TAB TENDOO (30/12/2026)
//
//  Cổng API Tendoo trả 403 cho nguồn chrome-extension:// — mọi lời gọi từ tiến
//  trình nền. Phần đọc doanh thu nay nhờ một trang seller-v4 gọi hộ.
//
//  Bài kiểm này ghim: mượn đúng tab, mở đúng một tab phụ rồi dọn, không đụng tab
//  của người dùng, không treo mãi, và cửa gọi hộ KHÔNG cho đi đâu ngoài đăng nhập
//  và đọc tổng.
// ============================================================================

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test, ghiChu, chay } = require('./chay');

const GoiQuaTab = require('../chung/goiQuaTab');
const GoiHo = require('../tendoo/goiHo');
const DiaChi = require('../chung/diaChiTendoo');
const CauNoi = require('../chung/cauNoi');

const GOC = path.join(__dirname, '..');
const doc = (f) => fs.readFileSync(path.join(GOC, f), 'utf8');

const POS = 'https://seller-v4.tendoo.vn/sales/pos';
const URL_PHU = GoiQuaTab.URL_TAB_PHU;
const LOGIN = 'https://apiv4.tendoo.vn/user/v2/auth/login';
const NHANH = { HAN_HOI_TAB: 20, HAN_CHO_TAB_PHU: 600, HAN_SAU_KHI_TAI: 40, NHIN_TAB: 5,
                HAN_GOI_HO: 1000 };

/** So mẫu chrome.tabs.query kiểu 'https://host/*'. */
const khop = (mau, url) => {
    const re = mau.split('*').map(p => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
    return new RegExp('^' + re + '$').test(String(url || ''));
};

/**
 * Chrome giả: các tab là thật trong bộ nhớ, `traLoi(tab, tin)` là kịch bản trên tab.
 * Mặc định tab nào cũng trả lời được và trả số 200.
 */
function chromeGia({ tabSan = [], traLoi, moLoi = false, trangThaiMoi = 'complete' } = {}) {
    const tabs = new Map(tabSan.map(t => [t.id,
        { url: POS, status: 'complete', active: false, ...t }]));
    let idKe = 100;
    const nk = { taoRa: [], dong: [], gui: [] };
    const macDinh = (t, tin) => (tin.loai === GoiQuaTab.LOAI_HOI
        ? { sanSang: true } : { status: 200, than: '{"ok":true}' });
    const api = {
        tabs: {
            query: async ({ url }) => [...tabs.values()].filter(t => khop(url, t.url)).map(t => ({ ...t })),
            create: async (o) => {
                if (moLoi) throw new Error('No current window');
                const t = { id: idKe++, url: o.url, status: trangThaiMoi, active: o.active };
                tabs.set(t.id, t); nk.taoRa.push(o);
                return { ...t };
            },
            get: async (id) => {
                const t = tabs.get(id);
                if (!t) throw new Error('No tab with id: ' + id);
                return { ...t };
            },
            remove: async (id) => {
                if (!tabs.delete(id)) throw new Error('No tab with id: ' + id);
                nk.dong.push(id);
            },
            sendMessage: async (id, tin) => {
                const t = tabs.get(id);
                if (!t) throw new Error('Could not establish connection. Receiving end does not exist.');
                nk.gui.push({ id, loai: tin.loai, tin });
                return (traLoi || macDinh)(t, tin, tabs);
            },
        },
    };
    return { api, tabs, nk, macDinh };
}

const moPhien = (g, nhip) => GoiQuaTab.moPhien({ chromeApi: g.api, nhip: { ...NHANH, ...nhip } });
const goi = (p, url = LOGIN, them = {}) => p.goiMang(url,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', ...them });

/** Chạy một lời hứa, quá 3 giây coi là treo. */
async function khongTreo(hua) {
    let hen;
    try {
        return await Promise.race([hua,
            new Promise((_, tuChoi) => { hen = setTimeout(() => tuChoi(new Error('treo mãi')), 3000); })]);
    } finally { clearTimeout(hen); }
}

ghiChu('── MƯỢN TAB CÓ SẴN, MỞ TAB PHỤ, DỌN ──');

test('⭐⭐⭐ có tab seller-v4 đang mở -> mượn, KHÔNG mở thêm, KHÔNG đóng của người dùng', async () => {
    const g = chromeGia({ tabSan: [{ id: 1 }] });
    const p = moPhien(g);
    const r = await goi(p);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(await r.json(), { ok: true });
    await p.dong();
    assert.deepStrictEqual(g.nk.taoRa, []);
    assert.deepStrictEqual(g.nk.dong, [], 'đóng mất tab của người dùng');
});

test('⭐⭐⭐ chỉ mượn tab seller-v4: tab v3 và trang đăng nhập không dùng', async () => {
    const g = chromeGia({ tabSan: [
        { id: 1, url: 'https://seller-v3.tendoo.vn/sales/pos' },
        { id: 2, url: 'https://id-v4.tendoo.vn/signin' }] });
    const p = moPhien(g);
    await goi(p);
    await p.dong();
    assert.ok(g.nk.gui.every(x => x.id >= 100), 'gọi qua tab không phải seller-v4');
    assert.strictEqual(g.nk.taoRa.length, 1);
});

test('⭐⭐⭐ tab ngủ, đông cứng, chưa nạp thì BỎ QUA (không đánh thức), tab câm cũng bỏ', async () => {
    const g = chromeGia({
        tabSan: [{ id: 1, discarded: true }, { id: 2, frozen: true },
                 { id: 3, status: 'unloaded' }, { id: 4 }],
        traLoi: (t, tin) => {
            if (t.id === 4) return undefined;              // bản extension cũ, không trả lời
            return tin.loai === GoiQuaTab.LOAI_HOI ? { sanSang: true } : { status: 200, than: '{}' };
        },
    });
    const p = moPhien(g);
    await goi(p);
    assert.ok(!g.nk.gui.some(x => x.id <= 3), 'hỏi tab đang ngủ -> đánh thức tab của người dùng');
    assert.deepStrictEqual(g.nk.taoRa, [{ url: URL_PHU, active: false }],
        'tab phụ phải mở ngầm, không giành màn hình');
    await p.dong();
    assert.deepStrictEqual(g.nk.dong, [100]);
});

test('⭐⭐⭐ tab phụ sót lại từ lượt trước: dùng lại rồi dọn, không mở cái mới', async () => {
    const g = chromeGia({ tabSan: [{ id: 1 }, { id: 2, url: URL_PHU }] });
    const p = moPhien(g);
    await goi(p);
    assert.ok(g.nk.gui.filter(x => x.loai === GoiQuaTab.LOAI_GOI).every(x => x.id === 2));
    await p.dong();
    assert.deepStrictEqual(g.nk.dong, [2]);
    assert.deepStrictEqual(g.nk.taoRa, []);
});

test('⭐⭐ tab phụ trả lời muộn (trang đang tải) -> đợi rồi dùng', async () => {
    let lan = 0;
    const g = chromeGia({
        trangThaiMoi: 'loading',
        traLoi: (t, tin) => {
            if (tin.loai !== GoiQuaTab.LOAI_HOI) return { status: 200, than: '{}' };
            if (++lan < 6) throw new Error('Receiving end does not exist.');
            return { sanSang: true };
        },
    });
    const p = moPhien(g);
    assert.strictEqual(await khongTreo(p.sanSang()), true);
    assert.strictEqual(g.nk.taoRa.length, 1);
});

test('⭐⭐⭐ tải xong mà vẫn câm (mất mạng) -> thôi sớm, cả lượt không mở thêm, vẫn dọn', async () => {
    const g = chromeGia({ traLoi: () => { throw new Error('Receiving end does not exist.'); } });
    const p = moPhien(g, { HAN_CHO_TAB_PHU: 3000 });
    const batDau = Date.now();
    assert.strictEqual(await khongTreo(p.sanSang()), false);
    assert.ok(Date.now() - batDau < 1500, 'đợi hết hạn dài dù đã tải xong');
    assert.strictEqual(await p.sanSang(), false);
    await assert.rejects(goi(p), TypeError);
    assert.strictEqual(g.nk.taoRa.length, 1, 'mỗi khách lại mở một tab nữa');
    await p.dong();
    assert.deepStrictEqual(g.nk.dong, [100]);
});

test('⭐⭐ trang tải mãi không xong -> hết HAN_CHO_TAB_PHU thì bỏ', async () => {
    const g = chromeGia({ trangThaiMoi: 'loading', traLoi: () => { throw new Error('x'); } });
    const p = moPhien(g, { HAN_CHO_TAB_PHU: 60 });
    assert.strictEqual(await khongTreo(p.sanSang()), false);
});

test('⭐⭐ người dùng đóng tab phụ lúc đang đợi -> bỏ ngay, không nổ', async () => {
    const g = chromeGia({
        trangThaiMoi: 'loading',
        traLoi: (t, tin, tabs) => { tabs.delete(t.id); throw new Error('x'); },
    });
    const p = moPhien(g);
    assert.strictEqual(await khongTreo(p.sanSang()), false);
    await p.dong();                      // đóng tab không còn -> không ném
});

test('⭐⭐ Chrome không mở được tab (không còn cửa sổ) -> false, không nổ', async () => {
    const g = chromeGia({ moLoi: true });
    const p = moPhien(g);
    assert.strictEqual(await p.sanSang(), false);
    await assert.rejects(goi(p), TypeError);
    await p.dong();
});

test('⭐⭐ hai lời gọi cùng lúc chỉ mở MỘT tab phụ', async () => {
    const g = chromeGia();
    const p = moPhien(g);
    await Promise.all([goi(p), goi(p), p.sanSang()]);
    assert.strictEqual(g.nk.taoRa.length, 1);
});

test('⭐⭐⭐ người dùng đã mở tab phụ ra và đi trang khác -> để yên', async () => {
    const g = chromeGia();
    const p = moPhien(g);
    await goi(p);
    Object.assign(g.tabs.get(100), { active: true, url: 'https://bongtom.store/ke-toan-tong-hop' });
    await p.dong();
    assert.deepStrictEqual(g.nk.dong, [], 'đóng mất trang người dùng đang xem');
});

test('⭐⭐ tab phụ đang được nhìn nhưng vẫn ở favicon -> đóng như thường', async () => {
    const g = chromeGia();
    const p = moPhien(g);
    await goi(p);
    g.tabs.get(100).active = true;
    await p.dong();
    assert.deepStrictEqual(g.nk.dong, [100]);
});

ghiChu('── GỌI HỎNG GIỮA CHỪNG ──');

test('⭐⭐⭐ tab bị đóng/chuyển trang đúng lúc gọi -> gọi lại MỘT lần bằng tab khác', async () => {
    const g = chromeGia({
        tabSan: [{ id: 1 }],
        traLoi: (t, tin, tabs) => {
            if (tin.loai === GoiQuaTab.LOAI_HOI) return { sanSang: true };
            if (t.id === 1) { tabs.delete(1); throw new Error('message port closed'); }
            return { status: 200, than: '{"tu":"tab moi"}' };
        },
    });
    const p = moPhien(g);
    const r = await goi(p);
    assert.deepStrictEqual(await r.json(), { tu: 'tab moi' });
    assert.strictEqual(g.nk.taoRa.length, 1);
});

test('⭐⭐⭐ hỏng cả hai lần -> TypeError, không lặp mãi', async () => {
    const g = chromeGia({
        traLoi: (t, tin) => (tin.loai === GoiQuaTab.LOAI_HOI ? { sanSang: true } : undefined),
    });
    const p = moPhien(g);
    await khongTreo(assert.rejects(goi(p), TypeError));
    assert.strictEqual(g.nk.gui.filter(x => x.loai === GoiQuaTab.LOAI_GOI).length, 2);
});

test('⭐⭐ trang trả mã lỗi HTTP -> như fetch: ok=false, giữ status, đọc được thân', async () => {
    const g = chromeGia({
        tabSan: [{ id: 1 }],
        traLoi: (t, tin) => (tin.loai === GoiQuaTab.LOAI_HOI ? { sanSang: true }
            : { status: 401, than: '{"code":"ASILA04"}' }),
    });
    const r = await goi(moPhien(g));
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.status, 401);
    assert.deepStrictEqual(await r.json(), { code: 'ASILA04' });
});

test('⭐⭐ thân không phải JSON -> json() hỏng như fetch thật', async () => {
    const g = chromeGia({
        tabSan: [{ id: 1 }],
        traLoi: (t, tin) => (tin.loai === GoiQuaTab.LOAI_HOI ? { sanSang: true }
            : { status: 502, than: '<html>Bad gateway' }),
    });
    const r = await goi(moPhien(g));
    await assert.rejects(r.json(), SyntaxError);
});

test('⭐⭐⭐ trang báo quá hạn -> AbortError; mất mạng -> TypeError (đúng như fetch)', async () => {
    for (const [loi, mong] of [['QUA_HAN', 'AbortError'], ['MAT_MANG', 'TypeError'], ['CAM', 'TypeError']]) {
        const g = chromeGia({
            tabSan: [{ id: 1 }],
            traLoi: (t, tin) => (tin.loai === GoiQuaTab.LOAI_HOI ? { sanSang: true } : { loi }),
        });
        await assert.rejects(goi(moPhien(g)), (e) => e.name === mong, loi);
    }
});

test('⭐⭐⭐ bên gọi hết hạn chờ -> AbortError ngay, tab còn sống thì giữ', async () => {
    const g = chromeGia({
        tabSan: [{ id: 1 }],
        traLoi: (t, tin) => (tin.loai === GoiQuaTab.LOAI_HOI ? { sanSang: true } : new Promise(() => {})),
    });
    const p = moPhien(g);
    const boHuy = new AbortController();
    setTimeout(() => boHuy.abort(), 30);
    await khongTreo(assert.rejects(goi(p, LOGIN, { signal: boHuy.signal }), (e) => e.name === 'AbortError'));
    assert.strictEqual(await p.sanSang(), true);
    assert.strictEqual(g.nk.taoRa.length, 0, 'tab còn sống mà vẫn bỏ');
});

test('⭐⭐ bên gọi hết hạn và tab đã đông cứng -> lời sau dùng tab khác', async () => {
    let cung = false;
    const g = chromeGia({
        tabSan: [{ id: 1 }],
        traLoi: (t, tin) => {
            if (t.id === 1 && cung) return new Promise(() => {});
            if (tin.loai === GoiQuaTab.LOAI_HOI) return { sanSang: true };
            if (t.id === 1) { cung = true; return new Promise(() => {}); }
            return { status: 200, than: '{}' };
        },
    });
    const p = moPhien(g);
    const boHuy = new AbortController();
    setTimeout(() => boHuy.abort(), 30);
    await khongTreo(assert.rejects(goi(p, LOGIN, { signal: boHuy.signal })));
    const r = await khongTreo(goi(p));
    assert.strictEqual(r.ok, true);
    assert.strictEqual(g.nk.taoRa.length, 1);
});

test('⭐⭐ hủy từ trước khi gọi -> AbortError, không gửi gì cho trang', async () => {
    const g = chromeGia({ tabSan: [{ id: 1 }] });
    const p = moPhien(g);
    await p.sanSang();
    const truoc = g.nk.gui.filter(x => x.loai === GoiQuaTab.LOAI_GOI).length;
    const boHuy = new AbortController();
    boHuy.abort();
    await assert.rejects(goi(p, LOGIN, { signal: boHuy.signal }), (e) => e.name === 'AbortError');
    assert.strictEqual(g.nk.gui.filter(x => x.loai === GoiQuaTab.LOAI_GOI).length, truoc);
});

ghiChu('── CỬA GỌI HỘ TRÊN TRANG ──');

test('⭐⭐⭐ CHỈ cho đăng nhập, đổi mã và đọc tổng — không đường nào khác', () => {
    for (const goc of ['https://apiv3.tendoo.vn', 'https://apiv4.tendoo.vn']) {
        for (const d of ['/user/v2/auth/login', '/user/v2/auth/exchange-code',
                         '/e-invoice/v2/invoices/summary']) {
            assert.ok(GoiHo.DUOC_PHEP.test(goc + d), goc + d);
        }
    }
    for (const u of [
        'https://apiv4.tendoo.vn/e-invoice/v2/invoices',
        'https://apiv4.tendoo.vn/e-invoice/v2/invoices/publish',
        'https://apiv4.tendoo.vn/order/v2/orders',
        'https://apiv4.tendoo.vn/user/v2/auth/info',
        'https://apiv4.tendoo.vn/e-invoice/v2/invoices/summary/../publish',
        'https://apiv4.tendoo.vn/user/v2/auth/login?x=1',
        'https://apiv4.tendoo.vn.evil.vn/user/v2/auth/login',
        'https://evil.vn/?u=https://apiv4.tendoo.vn/user/v2/auth/login',
        'http://apiv4.tendoo.vn/user/v2/auth/login',
        'https://apiv5.tendoo.vn/user/v2/auth/login',
        'https://bongtom.store/user/v2/auth/login',
    ]) {
        assert.ok(!GoiHo.DUOC_PHEP.test(u), 'lọt: ' + u);
    }
});

test('⭐⭐⭐ đường cấm -> {loi:CAM}, KHÔNG gọi mạng', async () => {
    let daGoi = false;
    const kq = await GoiHo.goiHo({ url: 'https://apiv4.tendoo.vn/e-invoice/v2/invoices/publish' },
        async () => { daGoi = true; });
    assert.deepStrictEqual(kq, { loi: 'CAM' });
    assert.strictEqual(daGoi, false);
});

test('⭐⭐ gửi đúng: POST, tiêu đề, thân, KHÔNG kèm cookie; trả status + chữ', async () => {
    let nhan = null;
    const kq = await GoiHo.goiHo({ url: LOGIN, headers: { 'app-platform': 'Addy' }, body: '{"a":1}' },
        async (u, o) => { nhan = { u, o }; return { status: 400, text: async () => '{"code":"ASILA04"}' }; });
    assert.deepStrictEqual(kq, { status: 400, than: '{"code":"ASILA04"}' });
    assert.strictEqual(nhan.u, LOGIN);
    assert.strictEqual(nhan.o.method, 'POST');
    assert.strictEqual(nhan.o.credentials, 'omit');
    assert.deepStrictEqual(nhan.o.headers, { 'app-platform': 'Addy' });
    assert.strictEqual(nhan.o.body, '{"a":1}');
});

test('⭐⭐ không nói hạn thì lấy hạn trong nhipDo.js', async () => {
    const that = globalThis.setTimeout;
    let han = null;
    globalThis.setTimeout = (f, ms, ...a) => { han = ms; return that(f, ms, ...a); };
    try {
        await GoiHo.goiHo({ url: LOGIN }, async () => ({ status: 200, text: async () => '' }));
    } finally { globalThis.setTimeout = that; }
    assert.strictEqual(han, require('../chung/nhipDo').HAN_GOI_HO);
});

test('⭐⭐ mất mạng -> MAT_MANG; treo quá hanMs -> QUA_HAN', async () => {
    assert.deepStrictEqual(await GoiHo.goiHo({ url: LOGIN }, async () => { throw new TypeError('Failed to fetch'); }),
        { loi: 'MAT_MANG' });
    const treo = (u, o) => new Promise((_, tuChoi) => o.signal.addEventListener('abort',
        () => tuChoi(Object.assign(new Error('x'), { name: 'AbortError' }))));
    assert.deepStrictEqual(await khongTreo(GoiHo.goiHo({ url: LOGIN, hanMs: 20 }, treo)), { loi: 'QUA_HAN' });
});

/** Nạp goiHo.js như Chrome nạp vào trang, trả hàm gửi tin vào tai nghe của nó. */
function napVaoTrang(fetchTrang) {
    const tai = [];
    const ngu = { chrome: { runtime: { id: 'ext-minh',
        onMessage: { addListener: (f) => tai.push(f) } } },
        fetch: fetchTrang, AbortController, setTimeout, clearTimeout, URL };
    ngu.globalThis = ngu;
    vm.createContext(ngu);
    for (const f of ['chung/nhipDo.js', 'tendoo/goiHo.js']) vm.runInContext(doc(f), ngu);
    return (tin, nguoiGui = { id: 'ext-minh' }) => new Promise((xong) => {
        let daTra = false;
        const giu = tai.some(f => f(tin, nguoiGui, (x) => { daTra = true; xong(x); }) === true);
        if (!giu && !daTra) xong(null);
    });
}

test('⭐⭐⭐ tai nghe trên trang: chỉ nghe chính extension này', async () => {
    let daGoi = 0;
    const gui = napVaoTrang(async () => { daGoi++; return { status: 200, text: async () => '{}' }; });
    assert.strictEqual(await gui({ loai: GoiQuaTab.LOAI_HOI }, { id: 'ext-khac' }), null);
    assert.strictEqual(await gui({ loai: GoiQuaTab.LOAI_GOI, url: LOGIN }, null), null);
    assert.strictEqual(await gui({ loai: GoiQuaTab.LOAI_GOI, url: LOGIN }, {}), null);
    assert.strictEqual(daGoi, 0);
});

test('⭐⭐ tai nghe trả lời hỏi thăm và gọi hộ bằng fetch của trang', async () => {
    const gui = napVaoTrang(async () => ({ status: 200, text: async () => '{"v":1}' }));
    assert.strictEqual(JSON.stringify(await gui({ loai: GoiQuaTab.LOAI_HOI })), '{"sanSang":true}');
    assert.strictEqual(JSON.stringify(await gui({ loai: GoiQuaTab.LOAI_GOI, url: LOGIN })),
        '{"status":200,"than":"{\\"v\\":1}"}');
    assert.strictEqual(await gui({ loai: 'hdt-hoi-san-sang' }), null, 'nghe cả tin của việc khác');
});

test('⭐⭐ hai đầu dùng cùng một tên tin', () => {
    assert.strictEqual(GoiQuaTab.LOAI_HOI, GoiHo.LOAI_HOI);
    assert.strictEqual(GoiQuaTab.LOAI_GOI, GoiHo.LOAI_GOI);
});

ghiChu('── MANIFEST: tab phụ chỉ có đúng kịch bản gọi hộ ──');

const manifest = JSON.parse(doc('manifest.json'));
const phu = (cs, url) => cs.matches.some(m => khop(m, url))
    && !(cs.exclude_matches || []).some(m => khop(m, url));
const filesVao = (url) => manifest.content_scripts.filter(c => phu(c, url)).flatMap(c => c.js);

test('⭐⭐⭐ tab phụ CHỈ nạp goiHo.js — không kịch bản bán hàng nào chạy ở đó', () => {
    assert.deepStrictEqual(filesVao(URL_PHU), ['chung/nhipDo.js', 'tendoo/goiHo.js']);
});

test('⭐⭐⭐ tab bán hàng seller-v4 nạp đủ như cũ, thêm goiHo.js', () => {
    const f = filesVao(POS);
    assert.ok(f.includes('tendoo/nhanLenh.js') && f.includes('tendoo/goiHo.js'));
    assert.ok(filesVao('https://seller-v4.tendoo.vn/callback?step=success').includes('tendoo/nhanLenh.js'));
});

test('⭐⭐⭐ tab phụ KHÔNG bao giờ bị nhận là tab bán hàng hay trang đăng nhập', async () => {
    const tim = CauNoi.taoTimTab({ tabs: { query: async ({ url }) =>
        [].concat(url).some(m => khop(m, URL_PHU)) ? [{ id: 1, url: URL_PHU }] : [] } });
    assert.strictEqual(await tim(), null);
    assert.ok(!DiaChi.LA_TRANG_DANG_NHAP.test(URL_PHU));
    assert.ok(!DiaChi.LA_TRANG_POS.test(URL_PHU));
});

test('⭐⭐ phần nền nạp goiQuaTab.js, sau diaChiTendoo và nhipDo', () => {
    const nen = /importScripts\(([\s\S]*?)\n\);/.exec(doc('background.js'))[1];
    const ds = [...nen.matchAll(/'([^']+\.js)'/g)].map(m => m[1]);
    for (const f of ['chung/diaChiTendoo.js', 'chung/nhipDo.js']) {
        assert.ok(ds.indexOf(f) >= 0 && ds.indexOf(f) < ds.indexOf('chung/goiQuaTab.js'), f);
    }
});

test('⭐⭐ chờ tab không dài hơn chừng cho phép của một lời hỏi', () => {
    const N = require('../chung/nhipDo');
    assert.ok(N.HAN_HOI_TAB < N.HAN_SAU_KHI_TAI && N.HAN_SAU_KHI_TAI < N.HAN_CHO_TAB_PHU);
});

chay('ĐỌC DOANH THU QUA TAB TENDOO (30/12/2026)');
