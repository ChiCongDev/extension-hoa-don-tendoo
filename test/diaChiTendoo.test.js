'use strict';

// ĐỊA CHỈ TENDOO — danh sách trắng những nơi máy được gõ mật khẩu của khách và
// phát hành hóa đơn. Lọt một địa chỉ giả là lộ mật khẩu; sót một địa chỉ thật là
// mọi lượt đều hỏng, đúng ca 03/12/2026.

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require(process.env.HDT_JSDOM || 'jsdom');
const { test, ghiChu, chay } = require('./chay');
const DiaChi = require('../chung/diaChiTendoo');

const GOC = path.join(__dirname, '..');
const doc = (f) => fs.readFileSync(path.join(GOC, f), 'utf8');
const manifest = JSON.parse(doc('manifest.json'));

ghiChu('— Trang đăng nhập: nơi máy gõ MẬT KHẨU —');

test('nhận trang đăng nhập thật của cả hai thế hệ', () => {
    for (const u of [
        'https://id-v3.tendoo.vn/vi/signin',
        'https://id-v3.tendoo.vn/vi/signin?callback=https%3A%2F%2Fseller-v3.tendoo.vn%2Fsales%2Fpos',
        // Hai địa chỉ dưới nhìn thấy thật 07/12/2026.
        'https://id-v4.tendoo.vn/vi/signin?callback=https%3A%2F%2Fseller-v4.tendoo.vn%2Fcallback'
            + '%3Fstep%3Dsuccess%26callback%3D%252Fsales%252Fpos',
        'https://id-v4.tendoo.vn/vi/signin?lng=vi&code=abc',
        'https://id-v4.tendoo.vn/en/signin#x',
        'https://id-v4.tendoo.vn/signin/',
    ]) assert.ok(DiaChi.LA_TRANG_DANG_NHAP.test(u), 'không nhận: ' + u);
});

test('⭐⭐⭐ KHÔNG nhận địa chỉ giả mạo hay địa chỉ na ná', () => {
    for (const u of [
        'http://id-v4.tendoo.vn/vi/signin',
        'https://id-v4.tendoo.vn.trang-la.com/vi/signin',
        'https://id-v4.tendoo.vn@trang-la.com/vi/signin',
        'https://id-v4xtendoo.vn/vi/signin',
        'https://id-v4.tendooxvn/vi/signin',
        'https://xid-v4.tendoo.vn/vi/signin',
        'https://trang-la.com/https://id-v4.tendoo.vn/vi/signin',
        'https://trang-la.com/?u=https://id-v4.tendoo.vn/vi/signin',
        'https://id-v5.tendoo.vn/vi/signin',
        'https://id-v44.tendoo.vn/vi/signin',
        'https://seller-v4.tendoo.vn/vi/signin',
        'https://id-v4.tendoo.vn/vi/signup',
        'https://id-v4.tendoo.vn/vi/signin-moi',
        // Chữ "signin" chỉ nằm trong tham số, không phải đường dẫn.
        'https://id-v4.tendoo.vn/?callback=/vi/signin',
        '', 'about:blank',
    ]) assert.ok(!DiaChi.LA_TRANG_DANG_NHAP.test(u), '❌ nhận nhầm: ' + u);
});

ghiChu('— Trang bán hàng —');

test('⭐⭐ chỉ nhận trang bán hàng của các thế hệ đã khai', () => {
    for (const u of ['https://seller-v3.tendoo.vn/sales/pos', 'https://seller-v4.tendoo.vn/sales/pos?a=1']) {
        assert.ok(DiaChi.LA_TRANG_POS.test(u), 'không nhận: ' + u);
    }
    for (const u of ['https://seller-v5.tendoo.vn/sales/pos', 'https://seller-v4.tendoo.vn/todo',
                     'https://seller-v4.tendoo.vn.trang-la.com/sales/pos',
                     'https://trang-la.com/?x=https://seller-v4.tendoo.vn/sales/pos',
                     'http://seller-v4.tendoo.vn/sales/pos']) {
        assert.ok(!DiaChi.LA_TRANG_POS.test(u), '❌ nhận nhầm: ' + u);
    }
});

test('⭐⭐ đứng ở /callback là CHƯA vào xong — đi tiếp lúc ấy là mất phiên', () => {
    for (const d of ['callback', 'callback/', 'callback?step=success&callback=%2Fsales%2Fpos', 'callback#x']) {
        assert.ok(!DiaChi.LA_TRANG_DA_VAO.test('https://seller-v4.tendoo.vn/' + d), '❌ coi là đã vào: /' + d);
    }
    for (const d of ['', 'todo', 'sales/pos', 'callbacks']) {
        assert.ok(DiaChi.LA_TRANG_DA_VAO.test('https://seller-v4.tendoo.vn/' + d), 'không nhận: /' + d);
    }
    assert.ok(!DiaChi.LA_TRANG_DA_VAO.test('https://id-v4.tendoo.vn/vi/signin'));
});

ghiChu('— Thế hệ —');

test('đọc đúng thế hệ của một địa chỉ', () => {
    assert.strictEqual(DiaChi.theHeCua('https://seller-v3.tendoo.vn/sales/pos'), 'v3');
    assert.strictEqual(DiaChi.theHeCua('https://id-v4.tendoo.vn/?callback=x'), 'v4');
    assert.strictEqual(DiaChi.theHeCua('https://SELLER-V4.tendoo.vn'), 'v4');
});

test('⭐⭐ không phải Tendoo, hoặc thế hệ chưa ai kiểm → null, không đoán', () => {
    for (const u of ['', null, undefined, 'about:blank', 'https://seller-v5.tendoo.vn/',
                     'https://tendoo.vn/', 'https://seller-v4.tendoo.vn.trang-la.com/',
                     'https://trang-la.com/seller-v4.tendoo.vn/']) {
        assert.strictEqual(DiaChi.theHeCua(u), null, String(u));
    }
});

test('trang bán hàng và API đi theo ĐÚNG thế hệ; không rõ thì có lối lui', () => {
    assert.strictEqual(DiaChi.urlPos('v3'), 'https://seller-v3.tendoo.vn/sales/pos');
    assert.strictEqual(DiaChi.urlPos('v4'), 'https://seller-v4.tendoo.vn/sales/pos');
    assert.strictEqual(DiaChi.gocApi('v4'), 'https://apiv4.tendoo.vn');
    for (const la of [undefined, null, '', 'v5', 'toString']) {
        assert.strictEqual(DiaChi.urlPos(la), 'https://seller-v4.tendoo.vn/sales/pos', String(la));
        assert.strictEqual(DiaChi.gocApi(la), undefined, String(la));
    }
});

test('⭐ chỉ nhắc "cần cập nhật extension" khi Tendoo lên thế hệ LẠ', () => {
    assert.match(DiaChi.nhacTheHeLa('https://id-v5.tendoo.vn/vi/signin'), /id-v5\.tendoo\.vn.*cập nhật/);
    for (const u of ['https://id-v4.tendoo.vn/vi/signin', 'https://seller-v3.tendoo.vn/sales/pos',
                     'https://trang-la.com/', '', null]) {
        assert.strictEqual(DiaChi.nhacTheHeLa(u), '', String(u));
    }
});

// ════════════════════════════════════════════════════════════════════════════
//  Trong Node mỗi file tự `require` thứ nó cần, nên nạp SAI THỨ TỰ hay QUÊN KHAI
//  một file thì mọi bài kiểm vẫn xanh — còn trong Chrome thì cả extension chết.
//  Hai bài dưới đây nạp đúng kiểu Chrome: không có require.
ghiChu('— Nạp đúng như Chrome nạp —');

test('⭐⭐⭐ tiến trình nền khởi động được khi KHÔNG có require', () => {
    const nghe = () => ({ addListener() {} });
    const g = vm.createContext({
        console, setTimeout, clearTimeout, URL, URLSearchParams, AbortController,
        TextEncoder, TextDecoder, crypto: globalThis.crypto, atob, btoa,
        fetch: async () => { throw new Error('không được gọi mạng'); },
        chrome: {
            storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} } },
            alarms: { create() {}, clear: async () => {}, getAll: async () => [], onAlarm: nghe() },
            runtime: { onStartup: nghe(), onInstalled: nghe(), onMessage: nghe(),
                       getManifest: () => ({ version: 'thu' }) },
            tabs: {}, action: { setBadgeText() {}, setBadgeBackgroundColor() {}, setTitle() {} },
        },
    });
    const chayTep = (f) => vm.runInContext(doc(f), g, { filename: f });
    g.importScripts = (...cac) => cac.forEach(chayTep);
    vm.runInContext('globalThis.self = globalThis;', g);
    chayTep(manifest.background.service_worker);

    assert.strictEqual(vm.runInContext('typeof require + typeof module', g), 'undefinedundefined');
    assert.strictEqual(g.HDT_DoiTaiKhoan.URL_POS, 'https://seller-v4.tendoo.vn/sales/pos');
    assert.ok(g.HDT_CauNoi.LA_POS_CU.test('https://seller-v4.tendoo.vn/sales/pos'));
});

/** Mở một trang Tendoo và chèn đúng những file manifest bảo chèn. */
function moTrang(url) {
    const khop = (mau) => new RegExp('^' + mau.split('*')
        .map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$').test(url);
    const dom = new JSDOM('<!doctype html><body></body>', { url, runScripts: 'outside-only' });
    const w = dom.window;
    const cacTai = [], daGoi = [];
    w.chrome = {
        runtime: { onMessage: { addListener: (f) => cacTai.push(f) } },
        storage: { local: { get: async () => ({}), set: async () => {} } },
    };
    w.fetch = async (u, o) => {
        daGoi.push({ url: String(u), the: o.headers.Authorization });
        return { ok: true, status: 200, json: async () => ({ success: true,
            data: { business_info: { current_store: { id: 'CH-1' } } } }) };
    };
    w.localStorage.setItem('@access_token', 'the-gia');
    for (const nhom of manifest.content_scripts.filter(c => c.matches.some(khop))) {
        for (const f of nhom.js) vm.runInContext(doc(f), dom.getInternalVMContext(), { filename: f });
    }
    return { daGoi, soTai: cacTai.length,
             hoi: (tin) => new Promise((xong) => {
                 if (!cacTai.some(f => f(tin, {}, xong))) xong(null);
             }) };
}

for (const v of DiaChi.CAC_THE_HE) {
    test(`⭐⭐⭐ trang bán hàng ${v}: hỏi tài khoản qua ĐÚNG API của ${v}`, async () => {
        const t = moTrang(`https://seller-${v}.tendoo.vn/sales/pos`);
        const kq = await t.hoi({ loai: 'hdt-lay-danh-tinh' });
        assert.strictEqual(kq.maCuaHang, 'CH-1', 'không đọc được cửa hàng đang mở');
        assert.ok(t.daGoi.length, 'không gọi API nào');
        for (const g of t.daGoi) {
            assert.ok(g.url.startsWith(`https://api${v}.tendoo.vn/`), 'gọi nhầm API: ' + g.url);
            assert.strictEqual(g.the, 'Bearer the-gia');
        }
    });

    test(`⭐⭐ trang bán hàng ${v}: sẵn sàng nhận lệnh, thẻ nhặt ra ghi rõ là của ${v}`, async () => {
        const t = moTrang(`https://seller-${v}.tendoo.vn/sales/pos`);
        const sanSang = await t.hoi({ loai: 'hdt-hoi-san-sang' });
        assert.deepStrictEqual([...sanSang.thieu], []);
        assert.strictEqual(sanSang.sanSang, true);
        assert.strictEqual((await t.hoi({ loai: 'hdt-nhat-the' })).theHe, v);
    });

    test(`⭐⭐ trang đăng nhập ${v}: có người nghe lệnh đăng nhập`, () => {
        assert.strictEqual(moTrang(`https://id-${v}.tendoo.vn/vi/signin?callback=x`).soTai, 1);
    });
}

test('⭐⭐⭐ thế hệ chưa ai kiểm: KHÔNG chèn gì, không nghe gì, không gọi gì', () => {
    for (const u of ['https://seller-v5.tendoo.vn/sales/pos', 'https://id-v5.tendoo.vn/vi/signin']) {
        const t = moTrang(u);
        assert.strictEqual(t.soTai, 0, u);
        assert.deepStrictEqual(t.daGoi, [], u);
    }
});

chay('ĐỊA CHỈ TENDOO — danh sách trắng, và nạp đúng như Chrome');
