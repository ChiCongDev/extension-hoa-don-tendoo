'use strict';

// ============================================================================
//  MỘT MÁY CHẠY EXTENSION, TRÊN ĐỒNG HỒ ẢO
//
//  Chạy THẬT background.js, cầu nối, hàng đợi, sổ ghi dấu, sổ từng tờ — và khi cần
//  thì cả vòng xuất từng tờ của tendoo/nhanLenh.js. Chỉ giả Tendoo, Sell, Telegram
//  và ĐỒNG HỒ. Đồng hồ ảo cho phép xếp hai chuỗi việc lệch nhau đúng từng mili-giây,
//  và cắt điện ở đúng mili-giây mình muốn; lần nào chạy cũng ra một kết quả.
//
//  ⚠️ BA THỨ CHẾT ĐỘC LẬP VỚI NHAU, y như ngoài đời: tiến trình nền, trang Tendoo, và
//  cả Chrome. Kho của extension và tờ hóa đơn đã ra thì không bao giờ mất.
// ============================================================================

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const GOC = path.join(__dirname, '..');
const GIAY = 1000, PHUT = 60 * GIAY;
const cham = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const sao = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

/** Đồng hồ ảo: hẹn giờ xếp hàng theo giờ ảo, không ai phải ngồi đợi thật. */
function taoDongHo() {
    let nay = Date.parse('2026-12-24T11:00:00Z');       // 18:00 giờ Việt Nam
    let so = 0;
    const hen = new Map();
    const daChet = new Set();
    // Nhường cho mọi lời hứa đã xong chạy tiếp, rồi mới được vặn đồng hồ.
    const lang = async () => { for (let i = 0; i < 3; i++) await new Promise(r => setImmediate(r)); };
    const keTiep = () => [...hen.values()].sort((a, b) => a.luc - b.luc || a.id - b.id)[0];

    /** Bộ hẹn giờ của một tiến trình. Tiến trình chết thì mọi hẹn của nó mất theo. */
    const cuaTienTrinh = (chu) => {
        const dat = (f, ms, lap) => {
            const cach = Math.max(0, Number(ms) || 0);
            if (daChet.has(chu)) return ++so;          // người chết không hẹn được ai
            hen.set(++so, { id: so, luc: nay + cach, f, cach: lap ? cach : null, chu });
            return so;
        };
        return {
            setTimeout: (f, ms) => dat(f, ms, false),
            setInterval: (f, ms) => dat(f, ms, true),
            clearTimeout: (id) => { hen.delete(id); },
            cho: (ms) => new Promise(r => { if (ms !== Infinity) dat(r, ms, false); }),
        };
    };
    const dh = {
        nay: () => nay,
        ...cuaTienTrinh('chrome'),
        cuaTienTrinh,
        giet: (chu) => { daChet.add(chu); for (const [id, h] of hen) if (h.chu === chu) hen.delete(id); },
        /** Đóng băng một tiến trình trong `ms`, rồi nó chạy tiếp từ đúng chỗ ấy. */
        dongBang: (chu, ms) => { for (const h of hen.values()) if (h.chu === chu) h.luc += ms; },
        /** Vặn đồng hồ tới khi `xong()` đúng, hoặc hết sạch việc. */
        async vanToi(xong = () => false) {
            for (let i = 0; i < 20000; i++) {
                await lang();
                if (xong()) return;
                const ke = keTiep();
                if (!ke) return;
                nay = Math.max(nay, ke.luc);
                if (ke.cach == null) hen.delete(ke.id); else ke.luc = nay + ke.cach;
                ke.f();
            }
            throw new Error('đồng hồ ảo quay mãi không hết việc');
        },
        /** Chạy tới ĐÚNG giờ `moc`: mọi việc hẹn trước giờ ấy đều đã xong. */
        async chayDen(moc) {
            await dh.vanToi(() => { const ke = keTiep(); return !ke || ke.luc > moc; });
            nay = Math.max(nay, moc);
        },
    };
    return dh;
}

/** Dịch mỗi tệp đúng một lần: có bài dựng cả nghìn máy, dịch lại từ đầu thì chậm gấp mười. */
const daDich = new Map();
function dich(tep) {
    if (!daDich.has(tep)) {
        daDich.set(tep, new vm.Script(fs.readFileSync(path.join(GOC, tep), 'utf8'), { filename: tep }));
    }
    return daDich.get(tep);
}

/** Một thế giới JavaScript riêng, chạy theo đồng hồ ảo. */
function taoTheGioi(dh, gio, them) {
    const g = vm.createContext({
        console, URL, URLSearchParams, AbortController, TextEncoder, TextDecoder,
        crypto: globalThis.crypto, atob, btoa, __gio: dh.nay,
        setTimeout: gio.setTimeout, clearTimeout: gio.clearTimeout,
        setInterval: gio.setInterval, clearInterval: gio.clearTimeout, ...them,
    });
    vm.runInContext(`{ const D = Date; globalThis.Date = class extends D {
        constructor(...a) { if (a.length) super(...a); else super(__gio()); }
        static now() { return __gio(); } }; }
        globalThis.self = globalThis;`, g);
    g.importScripts = (...cac) => cac.forEach(f => dich(f).runInContext(g));
    return g;
}

/**
 * Dựng một máy chạy extension thật.
 *
 * Mọi độ trễ là hàm nhận số thứ tự lần gọi (từ 0) và trả về mili-giây;
 * `Infinity` nghĩa là TREO, không bao giờ trả lời.
 *
 * @param {(lenh:object)=>number[]} [o.cacTo]  khách này chẻ thành những tờ bao nhiêu tiền.
 *        Có nó thì trang Tendoo chạy vòng xuất từng tờ THẬT của nhanLenh.js; không có thì
 *        trang trả lời một câu như `raKhach` dặn.
 * @param {boolean} [o.coChuong]  chuông `chrome.alarms` có kêu thật không
 */
function dungMay({ treGhi = () => 500, treDoc = () => 500, treTele = () => 300,
                   treXuLy = () => 8 * GIAY, treKho = 2, khoSom = false, teleTraLoi = () => 200,
                   ghiTraLoi = () => 200, raKhach = () => null,
                   tabTraLoi = null, tien = {}, cacTo = null, coChuong = false,
                   tuBam = true } = {}) {
    const dh = taoDongHo();
    const dem = { ghi: 0, doc: 0, tele: 0, xuLy: 0 };
    const nhatKy = [];                            // mọi việc đáng kể, kèm giờ ảo
    const ghiNhatKy = (viec, them = {}) => nhatKy.push({ luc: dh.nay(), viec, ...them });
    const soSell = new Map(Object.entries(tien).map(([ma, t]) => ['nen-' + ma, { ma, tien: t }]));
    const hoaDon = [];                            // những tờ Tendoo ĐÃ PHÁT HÀNH THẬT
    const kho = {
        'hdt-cai-dat-bang-thu': {
            tuBam, daHieu: tuBam, sellUrl: 'https://sell.gia', sellToken: 't',
            telegramToken: '1:x', telegramChatId: '5',
        },
        // Mọi khách chung một cửa hàng -> không đổi tài khoản, không cần mật khẩu.
        'hdt-kho-tai-khoan': { khach: Object.fromEntries(
            Object.keys(tien).map(ma => [ma, { maCuaHang: 'CH-1', tenDangNhap: 'x' }])) },
    };
    const tra = (than, status = 200) => ({ ok: status < 400, status, json: async () => sao(than) });

    /**
     * `chrome.storage.local` nhìn từ một tiến trình. Lệnh ghi chỉ có hiệu lực khi đã
     * tới đĩa; tiến trình chết trước lúc ấy thì chính nó cũng chưa đi tiếp được bước nào.
     *
     * ⚠️ Trang đã mất extension: gọi là NÉM NGAY, còn lời gọi đang dở thì TREO mãi.
     */
    const khoCua = (gio, hopLe = () => true, hong = () => false) => {
        const goi = (ten, lam) => {
            if (!hopLe()) throw new Error('Extension context invalidated.');
            // Kho làm việc ở một tiến trình khác. Lời gọi có hiệu lực NGAY rồi câu trả lời
            // mới về (`khoSom`), hoặc tới lúc trả lời mới có hiệu lực: cả hai đều xảy ra
            // được, nên bài quét chạy cả hai kiểu.
            const lamThat = () => { if (hong(ten)) throw new Error('IO error'); return lam(); };
            const som = khoSom && (() => { try { return { r: lamThat() }; } catch (e) { return { e }; } })();
            return gio.cho(treKho).then(() => {
                if (som && som.e) throw som.e;
                const r = som ? som.r : lamThat();
                return hopLe() ? r : new Promise(() => {});
            });
        };
        const cac = (k) => [].concat(k);
        return {
            get: (k) => goi('get', () => (k == null ? sao(kho)
                : Object.fromEntries(cac(k).filter(x => x in kho).map(x => [x, sao(kho[x])])))),
            set: (o) => { const c = sao(o); return goi('set', () => {
                for (const [k, v] of Object.entries(c)) {
                    if (k.startsWith('hdt-tung-to-phieu-') && !(k in kho)) ghiNhatKy('mo-phieu', { ma: v.maKH });
                }
                Object.assign(kho, c);
                if ('hdt-lich-su-chay' in c) ghiNhatKy('ghi-lich-su');
            }); },
            remove: (k) => goi('remove', () => { for (const x of cac(k)) delete kho[x]; }),
            getKeys: () => goi('getKeys', () => Object.keys(kho)),
        };
    };

    // ── TRANG TENDOO ────────────────────────────────────────────────────────
    let trang = null;

    /** Tải trang bán hàng: một thế giới mới, giỏ trống. */
    function moTrang() {
        const chu = Symbol('trang'), gio = dh.cuaTienTrinh(chu);
        const t = { chu, gio, hopLe: true, dangCho: new Set(), gioHang: [], hongKho: () => false };
        if (cacTo) {
            t.g = taoTheGioi(dh, gio, {});
            t.g.importScripts('chung/nhipDo.js', 'chung/soTungTo.js', 'tendoo/nhanLenh.js');
        }
        trang = t;
        return t;
    }

    /** Những bộ phận của trang bán hàng mà vòng xuất từng tờ cần. */
    function boPhan(t, lenh) {
        const tong = (chon) => chon.reduce((s, d) => s + d.gia * d.soLuong, 0);
        const k = khoCua(t.gio, () => t.hopLe, (ten) => t.hongKho(ten));
        return {
            tailieu: {},
            docCaiDat: async () => ({ docDuoc: true, tuBam, daHieu: tuBam, tranMoiHoaDon: 2e6 }),
            docKhoTaiKhoan: async () => kho['hdt-kho-tai-khoan'],
            taoBoNoi: () => ({ layPhien: async () => ({}) }),
            DanhTinh: { doc: () => ({ maCuaHang: 'CH-1' }), doiChieu: () => ({ khop: true }) },
            DocSanPham: { layTatCa: async () => { await t.gio.cho(200); return { maCuaHang: 'CH-1', hang: [] }; } },
            ChiaHoaDon: { lapKeHoach: () => {
                const ro = cacTo(lenh).map((x, i) => ({ tong: x,
                    chon: [{ ma: 'h' + i, ten: 'Hàng ' + i, gia: x, soLuong: 1, thanhTien: x }] }));
                return { ma: 'OK', ro, soRo: ro.length };
            } },
            BoGio: {
                boVaoGio: async (_, chon) => {
                    if (t.gioHang.length) return { ok: false, ma: 'GIO_KHONG_TRONG', thongBao: 'giỏ còn hàng' };
                    await t.gio.cho(800);
                    t.gioHang = chon;
                    return { ok: true, tongTendoo: tong(chon) };
                },
                xoaSachGio: async () => { await t.gio.cho(100); t.gioHang = []; return { ok: true }; },
                docCacDongGio: () => t.gioHang, docTongGio: () => tong(t.gioHang),
            },
            DauGio: { khopVoiGio: () => ({ khop: true }), moTa: () => '' },
            docDauGio: async () => null,
            ghiDauGio: (x) => k.set({ 'hdt-dau-gio': x }), xoaDauGio: () => k.remove('hdt-dau-gio'),
            BamThanhToan: { taoLuot: () => ({ bam: async (_, { tongMongDoi }) => {
                ghiNhatKy('bam', { ma: lenh.maKH, tong: tongMongDoi });
                await t.gio.cho(300);                  // bảng xác nhận hiện ra
                hoaDon.push({ ma: lenh.maKH, tong: tongMongDoi, luc: dh.nay() });
                await t.gio.cho(150);                  // giỏ trống, trang mới thấy là đã xong
                t.gioHang = [];
                return { ok: true };
            } }) },
            soTungTo: (id) => t.g.HDT_SoTungTo.taoPhiaTrang(k, id),
        };
    }

    const DUT = 'A listener indicated an asynchronous response by returning true, but the '
        + 'message channel closed before a response was received';
    const dut = (t) => { for (const hong of t.dangCho) hong(new Error(DUT)); t.dangCho.clear(); };

    // ── TIẾN TRÌNH NỀN ──────────────────────────────────────────────────────
    let nen = null;

    function moNen() {
        const chu = Symbol('nen'), gio = dh.cuaTienTrinh(chu);
        const n = { chu, nghe: {} };

        async function mang(url, o = {}) {
            url = String(url);
            if (url.startsWith('https://api.telegram.org/')) {
                const chu = JSON.parse(o.body).text, lan = dem.tele++;
                const ma = (/\((\w+)\)/.exec(chu) || [])[1] || null;
                ghiNhatKy('goi-tele', { ma });
                await gio.cho(treTele(lan, ma));
                const kq = teleTraLoi(lan, ma);
                if (kq === 'MAT_MANG') throw new Error('Failed to fetch');
                if (kq !== 200) return tra({ ok: false, error_code: kq, description: 'x' }, kq);
                ghiNhatKy('tin', { ma, chu });
                return tra({ ok: true, result: {} });
            }
            if (url.includes('/hoa-don/ghi-nhan')) {
                const lan = dem.ghi++;
                ghiNhatKy('goi-ghi', { soDong: JSON.parse(o.body).ban_ghi.length });
                await gio.cho(treGhi(lan));
                const kq = ghiTraLoi(lan);
                if (kq !== 200) return tra({}, kq);
                // Y như `apiGhiNhan` bên Sell: cùng mã lệnh thì dòng SAU đè dòng trước,
                // và chỉ 'RA_HOA_DON' mới được đếm tiền.
                for (const d of JSON.parse(o.body).ban_ghi) {
                    soSell.set(d.ma_lenh, { ma: d.ma_khach_hang, dong: d,
                                            tien: d.ket_qua === 'RA_HOA_DON' ? d.so_tien : 0 });
                }
                return tra({ thanh_cong: true });
            }
            if (url.includes('/hoa-don/ke-toan-bang')) {
                const lan = dem.doc++;
                ghiNhatKy('goi-doc');
                await gio.cho(treDoc(lan));
                const ds = Object.keys(tien), cong = {};
                ds.forEach((ma, i) => { cong[i + 1] = { xhd: 0 }; });
                for (const x of soSell.values()) cong[ds.indexOf(x.ma) + 1].xhd += x.tien;
                return tra({ khach: ds.map((ma, i) => ({ khach_hang_id: i + 1, ma_khach_hang: ma })),
                             cong_don: cong, dong: [] });
            }
            throw new Error('bài kiểm không được gọi: ' + url);
        }

        const TAB = { id: 7, url: 'https://seller-v4.tendoo.vn/sales/pos', status: 'complete' };
        function tabNghe(id, tin) {
            const t = trang;
            if (!t) return Promise.reject(new Error('Could not establish connection. Receiving end does not exist.'));
            return new Promise((xong, hong) => {
                // Tiến trình nền đã chết thì câu trả lời, hay tin "trang mất rồi", đều
                // không tới tai ai.
                const bao = (f) => (x) => { t.dangCho.delete(dut1); if (nen === n) f(x); };
                const dut1 = bao(hong);
                t.dangCho.add(dut1);
                Promise.resolve(trangTraLoi(t, tin)).then(bao(x => xong(sao(x))), bao(hong));
            });
        }
        async function trangTraLoi(t, tin) {
            if (tabTraLoi) { const r = tabTraLoi(tin); if (r !== undefined) return r; }
            switch (tin.loai) {
                case 'hdt-hoi-san-sang':
                    return { sanSang: true, thieu: [], gioTrong: !t.gioHang.length, soDongGio: t.gioHang.length };
                case 'hdt-don-gio': { const n = t.gioHang.length; t.gioHang = []; return { ok: true, daXoa: n }; }
                case 'hdt-lay-danh-tinh': return { maCuaHang: 'CH-1' };
                case 'hdt-xu-ly-khach': {
                    ghiNhatKy('bat-dau-khach', { ma: tin.lenh.maKH });
                    let kq;
                    if (cacTo) {
                        kq = await t.g.HDT_NhanLenh.xuLyMotLenh(tin.lenh, boPhan(t, tin.lenh));
                        // Trang mất extension thì gọi trả lời là ném lỗi, không ai nhận.
                        if (!t.hopLe) return new Promise(() => {});
                    } else {
                        await gio.cho(treXuLy(dem.xuLy++));
                        kq = raKhach(tin.lenh)
                            || { ok: true, ketQua: { daBamThanhToan: true, tong: tin.lenh.soTien } };
                    }
                    ghiNhatKy('xong-khach', { ma: tin.lenh.maKH });
                    return kq;
                }
                default: return {};
            }
        }

        const tai = (ten) => ({ addListener: (f) => { n.nghe[ten] = f; } });
        const g = taoTheGioi(dh, gio, {
            fetch: mang,
            chrome: {
                storage: { local: khoCua(gio) },
                alarms: {
                    // Chuông là của Chrome: tiến trình nền chết thì nó vẫn kêu, và chính
                    // nó dựng tiến trình nền dậy.
                    create(ten, { delayInMinutes: p }) {
                        if (!coChuong || p == null) return;
                        dh.clearTimeout(chuong.get(ten));
                        chuong.set(ten, dh.setTimeout(() => { may.batNen().nghe.chuong({ name: ten }); }, p * PHUT));
                    },
                    clear: async () => {}, getAll: async () => [], onAlarm: tai('chuong'),
                },
                tabs: { query: async () => (trang ? [TAB] : []),
                        get: async () => { if (!trang) throw new Error('No tab with id: 7.'); return TAB; },
                        remove: async () => {}, update: async () => {}, reload: async () => {},
                        create: async () => { moTrang(); return TAB; },
                        sendMessage: tabNghe },
                runtime: { onStartup: tai('mo'), onInstalled: tai('cai'), onMessage: tai('tin'),
                           getManifest: () => ({ version: 'thu' }) },
                action: { setBadgeText() {}, setBadgeBackgroundColor() {}, setTitle() {} },
            },
        });
        n.g = g;
        nen = n;
        g.importScripts('background.js');
        return n;
    }
    const chuong = new Map();

    const cua = (viec, ma) => nhatKy.filter(x => x.viec === viec && (ma === undefined || x.ma === ma));
    const may = {
        dh, kho, nhatKy, soSell, hoaDon, cua,
        tin: (ma) => cua('tin', ma).map(x => x.chu),
        /** Những dòng extension đã ghi mà Sell còn giữ cho khách này. */
        dongSell: (ma) => [...soSell.values()].filter(x => x.dong && x.ma === ma).map(x => x.dong),
        /** Tiền Tendoo đã phát hành thật cho khách này. */
        tienThat: (ma) => hoaDon.filter(x => x.ma === ma).reduce((s, x) => s + x.tong, 0),
        /** Bấm nút "Gửi sang Tendoo" bên trang Sell. Trả lúc nào thì trang mới báo xong lúc ấy. */
        bamTay(ds, ngaySoLieu = '24/12/2026') {
            const luot = { luc: null, kq: null };
            may.batNen().nghe.tin({ loai: 'hdt-tao-hoa-don', ngaySoLieu,
                       danhSach: ds.map(([ma, soTien, them]) => ({ maKH: ma, tenKH: 'Khach ' + ma, soTien, ...them })) },
                {}, (kq) => { luot.kq = kq; luot.luc = dh.nay(); });
            return luot;
        },
        /** Chuông hẹn giờ của mốc `moc` kêu. */
        chuong(moc) { may.batNen().nghe.chuong({ name: nen.g.HDT_HenGio.TIEN_TO + moc }); },
        chayHet: () => dh.vanToi(),
        chayToi: (xong) => dh.vanToi(xong),

        // ── Những kiểu đứt ──
        batNen: () => nen || moNen(),
        /** Chrome tắt RIÊNG tiến trình nền. Trang Tendoo không hay biết gì. */
        tatNen() { dh.giet(nen.chu); nen = null; },
        /** Trang Tendoo bị tải lại: mã đang chạy chết, trang mới lên với giỏ trống. */
        taiLaiTrang() { dong(); moTrang(); },
        dongTrang() { dong(); },
        /** Chuyển sang trang khác rồi bấm Back sau `ms`: trang cũ sống lại và CHẠY TIẾP. */
        diRoiQuayLai(ms) { const t = trang; dut(t); dh.dongBang(t.chu, ms); },
        /** Bấm ⟳ ở chrome://extensions: nền mới lên, trang cũ vẫn chạy nhưng mất extension. */
        taiLaiExtension() {
            dh.giet(nen.chu); trang.hopLe = false; trang.dangCho.clear();
            nen = null; moNen().nghe.cai({ reason: 'update' });
        },
        /** Chrome bị tắt ngang (mất điện, máy sập), mở lại sau `ms`. */
        async tatChrome(ms = 20 * GIAY) {
            dh.giet(nen.chu); dh.giet(trang.chu); trang.dangCho.clear();
            nen = null; trang = null;
            await dh.chayDen(dh.nay() + ms);
            moTrang();
            may.batNen().nghe.mo();
        },
        hongKhoCuaTrang(hong) { trang.hongKho = hong; },
        /** Người dùng F5 tab Tendoo sau khi mọi chuyện đã yên. */
        f5() { moTrang(); },
    };
    function dong() { const t = trang; dh.giet(t.chu); trang = null; dut(t); }
    moTrang();
    moNen();
    return may;
}

module.exports = { dungMay, taoDongHo, cham, GIAY, PHUT };
