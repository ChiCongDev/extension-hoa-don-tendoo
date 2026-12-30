'use strict';

// ============================================================================
//  SỔ TỪNG TỜ — chủ dự án duyệt 26/12/2026: "ra tờ nào ghi sổ ngay tờ đó".
//
//  CHUYỆN ĐÃ XẢY RA (dựng lại được bằng Chrome thật ở bản 2.45.3). Khách năm tờ, ra
//  được ba tờ (5.510.000đ) thì trang Tendoo bị tải lại:
//      Tendoo  ba hóa đơn thật
//      Sell    0 đồng
//      Telegram "⚠️ KHÔNG RÕ" trơ trọi, không một chữ lý do
//  Chrome bị tắt thì Sell không có dòng nào và Telegram im hẳn. Bấm tải lại extension
//  thì trang vẫn ra nốt MỌI tờ còn lại mà không sổ nào hay.
//
//  Bốn phần:
//    A. Từng bên của cuốn sổ, và MỌI cách hai bên xen vào nhau.
//    B. Câu kết luận: nói đúng cái mình biết, không nói quá.
//    C. Cả máy thật trên đồng hồ ảo, cắt ngang ở khắp nơi rồi so với tờ ra thật.
//    D. Lúc thu hồi: Telegram hỏng, Sell sập, lượt mới chen vào.
//  Phần của trang bán hàng (giỏ, nút bấm) nằm ở test/chiaHoaDon.test.js, phần E.
// ============================================================================

const assert = require('node:assert');
const { test, ghiChu, chay } = require('./chay');
const NhipDo = require('../chung/nhipDo');
const SoTungTo = require('../chung/soTungTo');
const { dungMay, GIAY, PHUT } = require('./mayNenGiaLap');

const HAN_THAT = { ...NhipDo };
const { DAU_PHIEU, DAU_SO, VI_SAO } = SoTungTo;
const nhip = () => new Promise(r => setImmediate(r));

/**
 * Kho giả, tuần tự hóa như chrome.storage thật và chép lại từng lời gọi.
 * `hong(ten, lan)` trả 'NEM' | 'TU_CHOI' | 'TREO' để dựng kiểu hỏng cho lời gọi ấy.
 */
function khoGia({ dau = {}, hong = () => null, coGetKeys = true } = {}) {
    const o = JSON.parse(JSON.stringify(dau)), goi = [];
    const lam = (ten, f) => {
        goi.push(ten);
        switch (hong(ten, goi.length)) {
            case 'NEM': throw new Error('Extension context invalidated.');
            case 'TU_CHOI': return Promise.reject(new Error('IO error'));
            case 'TREO': return new Promise(() => {});
            default: return Promise.resolve(f());
        }
    };
    const cac = (k) => (k == null ? Object.keys(o) : [].concat(k));
    const kho = {
        get: (k) => lam('get', () => JSON.parse(JSON.stringify(
            Object.fromEntries(cac(k).filter(x => x in o).map(x => [x, o[x]]))))),
        set: (x) => { const c = JSON.parse(JSON.stringify(x)); return lam('set', () => { Object.assign(o, c); }); },
        remove: (k) => lam('remove', () => { cac(k).forEach(x => delete o[x]); }),
    };
    if (coGetKeys) kho.getKeys = () => lam('getKeys', () => Object.keys(o));
    return { kho, o, goi };
}

const LENH = { id: 'L1', maKH: 'PA', tenKH: 'Phương Anh', soTien: 8000000 };
const TO_4 = { thu: 4, tong: 1500000, soTo: 5 };
const BA_TO = { tong: 5510000, soHoaDon: 3, soHoaDonTheoKeHoach: 5, daBamThanhToan: true, lech: 0 };

// ════════════════════════════════════════════════════════════════════════════
ghiChu('── A. HAI BÊN CÙNG DÙNG MỘT CUỐN SỔ ──');

/** Cho hai bên đi từng bước theo đúng thứ tự `lich` ("T" = trang, "N" = nền). */
async function theoLich(lich, viecTrang, viecNen, o) {
    const doi = { T: [], N: [] };
    const cua = (ben) => {
        const goc = khoGia().kho;                       // chỉ mượn hình dạng
        const that = {
            get: (k) => Object.fromEntries([].concat(k).filter(x => x in o).map(x => [x, JSON.parse(JSON.stringify(o[x]))])),
            set: (x) => { Object.assign(o, JSON.parse(JSON.stringify(x))); },
            remove: (k) => { [].concat(k).forEach(x => delete o[x]); },
            getKeys: () => Object.keys(o),
        };
        return Object.fromEntries(Object.keys(goc).map(ten =>
            [ten, (a) => new Promise(r => doi[ben].push(() => r(that[ten](a))))]));
    };
    const xong = { T: false, N: false };
    const t = viecTrang(cua('T')).finally(() => { xong.T = true; });
    const n = viecNen(cua('N')).finally(() => { xong.N = true; });
    const di = async (ben) => {
        while (!doi[ben].length && !xong[ben]) await nhip();
        const buoc = doi[ben].shift();
        if (buoc) buoc();
        await nhip();
    };
    for (const ben of lich) await di(ben);
    while (!xong.T || !xong.N) { await di('T'); await di('N'); }
    return { trang: await t, nen: await n };
}
/** Mọi cách trộn `t` bước của trang với `n` bước của nền. */
const tron = (t, n) => (t + n === 0 ? [''] : [
    ...(t ? tron(t - 1, n).map(x => 'T' + x) : []), ...(n ? tron(t, n - 1).map(x => 'N' + x) : [])]);

test('⭐⭐⭐ MỌI cách xen kẽ: trang được phép bấm thì nền PHẢI gọi tên tờ ấy', async () => {
    let bam = 0, khongBam = 0;
    for (const lich of tron(4, 4)) {
        const o = { [DAU_PHIEU + 'L1']: { id: 'L1', dong: false },
                    [DAU_SO + 'L1']: { luc: 1, ketQua: BA_TO, dangBam: null, xongHet: false } };
        const { trang, nen } = await theoLich(lich,
            async (kho) => (await SoTungTo.taoPhiaTrang(kho, 'L1').sapBam(TO_4)).ok,
            (kho) => SoTungTo.taoPhiaNen(kho, 'p').chot('L1', VI_SAO.MAT_TRANG), o);
        if (trang) {
            bam++;
            assert.strictEqual(nen.ma, 'KHONG_RO', `lịch ${lich}: trang đã bấm mà nền nói chắc là chưa bấm`);
            assert.match(nen.thongBao, /tờ thứ 4\/5 \(1\.500\.000\)/);
        } else { khongBam++; }
    }
    assert.ok(bam && khongBam, 'cảnh thử phải có cả hai kết cục');
});

test('⭐⭐⭐ thu hồi lúc khởi động cũng vậy, ở MỌI cách xen kẽ', async () => {
    let bam = 0;
    for (const lich of tron(4, 5)) {
        const o = { [DAU_PHIEU + 'L1']: { id: 'L1', dong: false, phien: 'cu', moLuc: 1 } };
        const { trang, nen } = await theoLich(lich,
            async (kho) => (await SoTungTo.taoPhiaTrang(kho, 'L1').sapBam({ ...TO_4, thu: 1 })).ok,
            async (kho) => {
                const p = SoTungTo.taoPhiaNen(kho, 'moi');
                assert.deepStrictEqual(await p.dongMoCoi(true), ['L1']);
                return SoTungTo.ketLuan((await p.doc('L1')).so, VI_SAO.MAY_TAT);
            }, o);
        if (trang) { bam++; assert.strictEqual(nen.ma, 'KHONG_RO', 'lịch ' + lich); }
    }
    assert.ok(bam, 'chưa lần nào trang được phép bấm -> bài này không kiểm được gì');
});

/** Hạn chờ thật là 5 giây; bài thử không ngồi đợi thật. */
async function hanNgan(f) {
    Object.assign(NhipDo, { HAN_GHI_SO: 20, NHIP_GHI_LAI_SO: 1 });
    try { return await f(); } finally { Object.assign(NhipDo, HAN_THAT); }
}

for (const kieu of ['NEM', 'TU_CHOI', 'TREO']) {
    test(`⭐⭐⭐ kho hỏng hẳn kiểu ${kieu} -> KHÔNG được bấm, không ném lỗi, không treo`, () => hanNgan(async () => {
        const { kho } = khoGia({ dau: { [DAU_PHIEU + 'L1']: { id: 'L1' } }, hong: () => kieu });
        const p = SoTungTo.taoPhiaTrang(kho, 'L1');
        const r = await p.sapBam(TO_4);
        assert.strictEqual(r.ok, false);
        assert.match(r.thongBao, /KHÔNG bấm thêm tờ nào/);
        assert.strictEqual((await p.daRa(BA_TO, false)).ok, false);
    }));
    test(`⭐⭐ kho hỏng HAI lần kiểu ${kieu} rồi chạy lại -> vẫn bấm được`, () => hanNgan(async () => {
        const { kho, o } = khoGia({ dau: { [DAU_PHIEU + 'L1']: { id: 'L1' } }, hong: (t, lan) => (lan <= 2 ? kieu : null) });
        assert.strictEqual((await SoTungTo.taoPhiaTrang(kho, 'L1').sapBam(TO_4)).ok, true);
        assert.deepStrictEqual(o[DAU_SO + 'L1'].dangBam, TO_4);
    }));
}

test('⭐⭐ ghi được mà ĐỌC phiếu không được -> cũng không bấm', () => hanNgan(async () => {
    const { kho, o } = khoGia({ dau: { [DAU_PHIEU + 'L1']: { id: 'L1' } }, hong: (t) => (t === 'get' ? 'NEM' : null) });
    assert.strictEqual((await SoTungTo.taoPhiaTrang(kho, 'L1').sapBam(TO_4)).ok, false);
    assert.strictEqual(o[DAU_SO + 'L1'].dangBam, null, 'không bấm mà vẫn khai đang bấm');
}));

test('⭐⭐ phiếu ĐÓNG rồi -> không bấm, gỡ lời khai; phiếu MẤT -> không bấm, không để rác', async () => {
    const a = khoGia({ dau: { [DAU_PHIEU + 'L1']: { id: 'L1', dong: true } } });
    assert.strictEqual((await SoTungTo.taoPhiaTrang(a.kho, 'L1').sapBam(TO_4)).ok, false);
    assert.strictEqual(a.o[DAU_SO + 'L1'].dangBam, null);
    const b = khoGia();
    assert.strictEqual((await SoTungTo.taoPhiaTrang(b.kho, 'L1').sapBam(TO_4)).ok, false);
    assert.deepStrictEqual(b.o, {});
});

test('⭐⭐ sổ CHỈ giữ con số: không tên hàng, không tên tài khoản, không mã cửa hàng', async () => {
    const { kho, o } = khoGia({ dau: { [DAU_PHIEU + 'L1']: { id: 'L1' } } });
    await SoTungTo.taoPhiaTrang(kho, 'L1').daRa({ ...BA_TO, taiKhoan: '0901234567', maCuaHang: 'CH-BI-MAT',
        cacMon: [{ ten: 'Sữa rửa mặt' }], cacHoaDon: [{ tong: 1, cacMon: [{ ten: 'Kem nền' }] }] }, false);
    const chu = JSON.stringify(o[DAU_SO + 'L1']);
    for (const x of ['0901234567', 'CH-BI-MAT', 'Sữa', 'Kem']) assert.ok(!chu.includes(x), 'sổ còn giữ: ' + x);
    assert.strictEqual(o[DAU_SO + 'L1'].ketQua.tong, 5510000);
});

test('⭐⭐ thu hồi: phiếu của CHÍNH MÌNH không bao giờ bị đụng, dù im bao lâu', async () => {
    const { kho } = khoGia();
    const p = SoTungTo.taoPhiaNen(kho, 'toi');
    await p.mo(LENH, '24/12/2026');
    const that = Date.now;
    try {
        Date.now = () => that() + 60 * PHUT;
        assert.deepStrictEqual(await p.dongMoCoi(true), []);
        assert.deepStrictEqual(await p.dongMoCoi(false), []);
    } finally { Date.now = that; }
    assert.strictEqual((await p.doc('L1')).phieu.dong, false);
});

test('⭐⭐⭐ thu hồi khi KHÔNG CHẮC trang đã chết: phải đợi im đủ lâu, tính từ LẦN GHI CUỐI', async () => {
    const { kho } = khoGia();
    await SoTungTo.taoPhiaNen(kho, 'cu').mo(LENH, null);
    const p = SoTungTo.taoPhiaNen(kho, 'moi'), that = Date.now, dau = that();
    const luc = (ms) => { Date.now = () => dau + ms; };
    try {
        luc(HAN_THAT.HAN_COI_LA_DUT - GIAY);
        assert.deepStrictEqual(await p.dongMoCoi(false), [], 'khách vừa mở mà đã bị coi là đứt');
        await SoTungTo.taoPhiaTrang(kho, 'L1').daRa(BA_TO, false);         // trang vẫn đang ra tờ
        luc(2 * HAN_THAT.HAN_COI_LA_DUT - 3 * GIAY);
        assert.deepStrictEqual(await p.dongMoCoi(false), [], 'trang vừa ghi mà đã bị coi là đứt');
        luc(2 * HAN_THAT.HAN_COI_LA_DUT + GIAY);
        assert.deepStrictEqual(await p.dongMoCoi(false), ['L1']);
    } finally { Date.now = that; }
});

test('⭐⭐ sổ không còn phiếu -> dọn; ô khác của extension thì TUYỆT ĐỐI không đụng', async () => {
    for (const coGetKeys of [true, false]) {          // `getKeys` chỉ có từ Chrome 130
        const khac = { 'hdt-cai-dat': { a: 1 }, 'hdt-kho-tai-khoan': { khach: {} }, 'hdt-so-ghi-dau': [1] };
        const { kho, o } = khoGia({ coGetKeys, dau: { ...khac, [DAU_SO + 'cu']: { luc: 1 },
            [DAU_PHIEU + 'L1']: { id: 'L1', phien: 'cu', moLuc: 1 }, [DAU_SO + 'L1']: { luc: 2 } } });
        const p = SoTungTo.taoPhiaNen(kho, 'moi');
        assert.deepStrictEqual(await p.dongMoCoi(true), ['L1']);
        assert.ok(!(DAU_SO + 'cu' in o), 'rác không được dọn');
        assert.strictEqual(await p.conPhieu(), true);
        await p.xoa('L1');
        assert.strictEqual(await p.conPhieu(), false);
        assert.deepStrictEqual(o, khac);
    }
});

// ════════════════════════════════════════════════════════════════════════════
ghiChu('── B. CÂU KẾT LUẬN: nói đúng cái mình biết ──');

test('⭐⭐⭐ bốn cảnh, bốn câu', () => {
    const k = (so) => SoTungTo.ketLuan(so, VI_SAO.MAT_TRANG);

    assert.deepStrictEqual(k(null), { ok: false, ma: 'TAB_KHONG_TRA_LOI', ketQua: undefined,
        thongBao: 'Trang Tendoo bị đóng, tải lại hoặc chuyển sang trang khác giữa chừng. '
            + 'CHƯA bấm Thanh toán tờ nào, chưa ra hóa đơn nào.' });

    assert.strictEqual(k({ ketQua: BA_TO, dangBam: null }).ma, 'TAB_KHONG_TRA_LOI');
    assert.strictEqual(k({ ketQua: BA_TO, dangBam: null }).thongBao,
        'Đã phát hành 3/5 hóa đơn (5.510.000) rồi dừng: trang Tendoo bị đóng, tải lại hoặc '
        + 'chuyển sang trang khác giữa chừng. Những tờ còn lại CHƯA bấm.');

    // Trang mất thì extension vẫn sống, sổ chắc chắn đủ. Cả máy tắt thì có thể là mất
    // điện, và vài giây cuối có thể chưa xuống tới đĩa: phải nói ra, đừng quả quyết.
    assert.match(SoTungTo.ketLuan({ ketQua: BA_TO, dangBam: null }, VI_SAO.MAY_TAT).thongBao,
        /Những tờ còn lại CHƯA bấm\. Riêng khi máy vừa MẤT ĐIỆN đột ngột thì hãy mở Tendoo đối chiếu lại/);

    const kr = k({ ketQua: BA_TO, dangBam: TO_4 });
    assert.strictEqual(kr.ma, 'KHONG_RO');
    assert.strictEqual(kr.ketQua, BA_TO, 'mất số tiền của ba tờ đã ra');
    assert.match(kr.thongBao, /đúng lúc đang bấm tờ thứ 4\/5 \(1\.500\.000\) — KHÔNG RÕ tờ ấy đã ra hay chưa\. Hãy mở Tendoo kiểm tra\.$/);

    assert.deepStrictEqual(k({ ketQua: BA_TO, dangBam: null, xongHet: true }), { ok: true, ketQua: BA_TO });
});

test('⭐⭐⭐ kho không đọc được lúc kết luận -> nói KHÔNG RÕ, tuyệt đối không nói "chưa bấm"', () => hanNgan(async () => {
    for (const hongTu of [1, 2, 3]) {
        const { kho } = khoGia({ dau: { [DAU_PHIEU + 'L1']: { id: 'L1' } }, hong: (t, lan) => (lan >= hongTu ? 'NEM' : null) });
        const r = await SoTungTo.taoPhiaNen(kho, 'p').chot('L1', VI_SAO.MAT_TRANG);
        assert.strictEqual(r.ma, 'KHONG_RO', `hỏng từ lời gọi thứ ${hongTu}`);
        assert.ok(!/CHƯA/.test(r.thongBao), r.thongBao);
    }
}));

// ════════════════════════════════════════════════════════════════════════════
ghiChu('── C. CẢ MÁY THẬT, CẮT NGANG Ở KHẮP NƠI ──');

const NAM_TO = [2000000, 1770000, 1740000, 1500000, 990000];
const TONG_5 = NAM_TO.reduce((a, b) => a + b);
const may5 = (o) => dungMay({ tien: { A: 1e6, B: 2e6 }, coChuong: true,
                              cacTo: (l) => (l.maKH === 'A' ? NAM_TO : [l.soTien]), ...o });
/** Chạy tới lúc trang đã ra xong `n` tờ và đang bày giỏ cho tờ kế. */
const raDuoc = async (may, n) => {
    await may.chayToi(() => may.hoaDon.length === n);
    await may.dh.chayDen(may.dh.nay() + 900);
};
/**
 * Đúng MỘT tin. Riêng khi máy tắt ĐÚNG LÚC tin đang gửi thì chịu mất: dấu "đã báo" đặt
 * trước khi gửi nên không nhắn lại (luật cũ "thà mất tin hơn báo trùng"). Sell vẫn đủ tiền.
 */
const dungMotTin = (may, ma) => may.tin(ma).length === 1 || (may.tin(ma).length === 0
    && JSON.stringify(may.kho['hdt-telegram-da-bao'] || '').includes(may.dongSell(ma)[0].ma_lenh));
const rac = (may) => Object.keys(may.kho).filter(k => k.startsWith('hdt-tung-to-'));

const DUT = {
    'trang bị tải lại': (m) => m.taiLaiTrang(),
    'trang bị đóng': (m) => m.dongTrang(),
    'trang đi nơi khác rồi bấm Back': (m) => m.diRoiQuayLai(30 * GIAY),
    'Chrome tắt ngang rồi mở lại': (m) => m.tatChrome(),
    'extension bị tải lại': (m) => m.taiLaiExtension(),
};

for (const [ten, dut] of Object.entries(DUT)) {
    test(`⭐⭐⭐ ra 3/5 tờ thì ${ten} -> Sell và Telegram có đủ 5.510.000`, async () => {
        const may = may5();
        may.bamTay([['A', TONG_5]]);
        await raDuoc(may, 3);
        await dut(may);
        await may.chayHet();
        assert.strictEqual(may.tienThat('A'), 5510000, 'máy còn ra thêm tờ sau khi đứt');
        const ds = may.dongSell('A');
        assert.strictEqual(ds.length, 1);
        assert.strictEqual(ds[0].ket_qua, 'RA_HOA_DON');
        assert.strictEqual(ds[0].so_tien, 5510000);
        assert.strictEqual(ds[0].ngay, '2026-12-24');
        assert.strictEqual(may.tin('A').length, 1, 'phải đúng một tin');
        assert.match(may.tin('A')[0], /^✅ Đã xuất hóa đơn/);
        assert.match(may.tin('A')[0], /Đã phát hành 3\/5 hóa đơn \(5\.510\.000\) rồi dừng: .*Những tờ còn lại CHƯA bấm\./);
        assert.deepStrictEqual(rac(may), [], 'còn phiếu cũ trong kho');
    });
}

for (const ten of ['Chrome tắt ngang rồi mở lại', 'extension bị tải lại']) {
    test(`⭐⭐⭐ ${ten} -> báo trong vòng một phút, không trông vào chuông`, async () => {
        // Chrome không hứa giữ chuông qua lần khởi động lại, còn người dùng thì đang chờ.
        const may = may5({ coChuong: false });
        may.bamTay([['A', TONG_5]]);
        await raDuoc(may, 3);
        const luc = may.dh.nay();
        await DUT[ten](may);
        await may.chayHet();
        assert.strictEqual(may.dongSell('A')[0].so_tien, 5510000);
        assert.ok(may.cua('tin', 'A')[0].luc - luc < PHUT, 'báo quá muộn');
    });
}

test('⭐⭐⭐ RIÊNG tiến trình nền chết: trang ra nốt cả 5 tờ, và cả 5 đều được báo', async () => {
    const may = may5();
    may.bamTay([['A', TONG_5]]);
    await raDuoc(may, 2);
    may.tatNen();
    await may.chayHet();
    assert.strictEqual(may.tienThat('A'), TONG_5);
    assert.strictEqual(may.dongSell('A')[0].so_tien, TONG_5);
    assert.strictEqual(may.tin('A').length, 1);
    assert.ok(!/rồi dừng/.test(may.tin('A')[0]), 'ra đủ năm tờ mà còn nói là dừng giữa chừng');
});

test('⭐⭐⭐ dòng báo lại giống HỆT dòng của lượt êm: kiểu xuất, số tiền, hạn chạy, câu chữ', async () => {
    // Tiền người dùng tự đặt, và hôm nay là ngày cuối của hạn.
    const mot = async (dut) => {
        const may = may5();
        may.bamTay([['A', TONG_5, { soTienDat: TONG_5, ngayCuoiTuChon: true }]]);
        if (dut) { await raDuoc(may, 4); may.tatNen(); }
        await may.chayHet();
        const [{ chay_luc: luc, ma_lenh: ma, ...dong }] = may.dongSell('A');
        assert.ok(luc && ma, 'mất mã lệnh hoặc giờ xuất');
        return { dong, tin: may.tin('A').map(x => x.replace(/\d\d:\d\d:\d\d/g, '')) };
    };
    const em = await mot(false);
    assert.strictEqual(em.dong.kieu_xuat, 'tu_chon');
    assert.match(em.tin[0], /NGÀY CUỐI/);
    assert.deepStrictEqual(await mot(true), em);
});

test('⭐⭐⭐ Chrome tắt đêm, SÁNG HÔM SAU mới mở -> ngày và giờ vẫn là của hôm đứt', async () => {
    const may = may5();
    may.bamTay([['A', TONG_5]], '23/12/2026');
    await raDuoc(may, 3);
    const luc = may.dh.nay();
    await may.tatChrome(14 * 60 * PHUT);
    await may.chayHet();
    const [d] = may.dongSell('A');
    assert.strictEqual(d.ngay, '2026-12-23');
    assert.strictEqual(d.so_tien, 5510000);
    assert.ok(Math.abs(d.chay_luc - luc) < 5 * GIAY, 'giờ xuất bị đẩy sang sáng hôm sau: ' + new Date(d.chay_luc));
});

test('⭐⭐⭐ quét khắp một lượt, mọi kiểu đứt: tiền bên Sell luôn khớp với tờ ra thật', async () => {
    const BA = [2000000, 1770000, 1740000], tong = BA.reduce((a, b) => a + b);
    let soLan = 0, coKhongRo = 0;
    for (const khoSom of [false, true]) {
        const dung3 = () => dungMay({ tien: { A: 1e6 }, coChuong: true, cacTo: () => BA, khoSom });
        const em = dung3(), luot = em.bamTay([['A', tong]]), dau = em.dh.nay();
        await em.chayToi(() => luot.kq);
        const dai = em.dh.nay() - dau;
        for (const dut of [...Object.values(DUT), (m) => m.tatNen()]) {
            // Bước lẻ, để hai lần quét không cùng rơi vào một chỗ.
            for (let t = soLan % 53; t <= dai; t += 263) {
                const may = dung3();
                may.bamTay([['A', tong]]);
                await may.dh.chayDen(dau + t);
                await dut(may);
                await may.chayHet();
                soLan++;
                const that = may.tienThat('A'), noi = `cắt ở ${t} ms, ${dut}, ra thật ${that}`;
                if (!may.cua('mo-phieu', 'A').length) { assert.strictEqual(that, 0, noi); continue; }

                const ds = may.dongSell('A');
                assert.strictEqual(ds.length, 1, `${noi}: Sell có ${ds.length} dòng`);
                const dem = ds[0].ket_qua === 'RA_HOA_DON' ? ds[0].so_tien : 0;
                const kr = /đang bấm tờ thứ \d\/3 \(([\d.]+)\) — KHÔNG RÕ/.exec(ds[0].ly_do || '');
                const treo = kr ? Number(kr[1].replace(/\./g, '')) : 0;
                if (kr) coKhongRo++;
                // Hoặc khớp từng đồng, hoặc thiếu ĐÚNG cái tờ mà máy đã gọi tên ra.
                assert.ok(dem === that || dem + treo === that, `${noi}: Sell ${dem}, tờ không rõ ${treo}`);
                const phaiGhi = dem ? 'RA_HOA_DON' : kr ? 'TREO' : 'LOI';
                assert.strictEqual(ds[0].ket_qua, phaiGhi, noi);
                for (const x of may.tin('A')) {
                    assert.match(x, dem ? /^✅ Đã xuất/ : kr ? /^⚠️ KHÔNG RÕ/ : /^❌ KHÔNG xuất/, noi);
                }

                assert.ok(dungMotTin(may, 'A'), `${noi}: ${may.tin('A').length} tin`);
                assert.deepStrictEqual(rac(may), [], noi);
            }
        }
    }
    assert.ok(soLan > 300 && coKhongRo > 0, `mới quét ${soLan} lần, ${coKhongRo} lần có tờ không rõ`);
});

test('⭐⭐⭐ khách trước đứt vì trang tải lại -> khách SAU vẫn chạy bình thường', async () => {
    const may = may5();
    const luot = may.bamTay([['A', TONG_5], ['B', 700000]]);
    await raDuoc(may, 3);
    may.taiLaiTrang();
    await may.chayHet();
    assert.strictEqual(may.tienThat('B'), 700000, 'khách sau bị kéo đổ theo');
    assert.strictEqual(may.dongSell('B')[0].so_tien, 700000);
    assert.strictEqual(may.tin('B').length, 1);
    assert.strictEqual(luot.kq.dung, false, JSON.stringify(luot.kq));
});

test('⭐⭐⭐ KHÔNG đứt gì -> Sell và Telegram y như bản cũ, kho sạch', async () => {
    const may = may5();
    may.bamTay([['A', TONG_5], ['B', 700000]]);
    await may.chayHet();
    assert.strictEqual(may.dongSell('A')[0].so_tien, TONG_5);
    assert.strictEqual(may.dongSell('B')[0].so_tien, 700000);
    assert.deepStrictEqual([may.tin('A').length, may.tin('B').length], [1, 1]);
    assert.deepStrictEqual(rac(may), []);
});

test('⭐⭐⭐ khách RẤT LÂU (chuông kêu giữa chừng) -> không bị báo đứt oan', async () => {
    // 40 tờ là mức nhiều nhất một khách được ra; cho kho chậm để lượt kéo quá 5 phút.
    const to = Array(40).fill(1500000), tong = 40 * 1500000;
    const may = dungMay({ tien: { A: 1e6 }, coChuong: true, cacTo: () => to, treKho: 4000 });
    may.bamTay([['A', tong]]);
    const dau = may.dh.nay();
    await may.chayHet();
    assert.strictEqual(may.tienThat('A'), tong);
    assert.ok(may.hoaDon[39].luc - dau > (NhipDo.CHUONG_THU_HOI_PHUT + 1) * PHUT,
        'lượt chưa đủ dài để chuông kêu giữa chừng');
    assert.strictEqual(may.dongSell('A').length, 1);
    assert.strictEqual(may.dongSell('A')[0].so_tien, tong);
    assert.deepStrictEqual(may.tin('A').map(x => /rồi dừng/.test(x)), [false]);
});

test('⭐⭐ trang không ghi được sổ từ tờ 3 (extension vẫn sống) -> dừng, báo đúng hai tờ', async () => {
    const may = may5();
    may.bamTay([['A', TONG_5], ['B', 700000]]);
    await may.chayToi(() => may.hoaDon.length === 2);
    may.hongKhoCuaTrang(() => true);
    await may.chayToi(() => may.cua('xong-khach', 'A').length);
    may.hongKhoCuaTrang(() => false);
    await may.chayHet();
    assert.strictEqual(may.tienThat('A'), 3770000);
    assert.strictEqual(may.dongSell('A')[0].so_tien, 3770000);
    assert.match(may.tin('A')[0], /Đã phát hành 2\/5 .*mất liên lạc với extension/);
    assert.strictEqual(may.tienThat('B'), 700000, 'giỏ bẩn chặn mất khách sau');
});

// ════════════════════════════════════════════════════════════════════════════
ghiChu('── D. LÚC THU HỒI: mạng hỏng, lượt mới chen vào ──');

test('⭐⭐⭐ mở Chrome lên mà Telegram chưa vào mạng -> nhắn lại sau, vẫn ĐÚNG MỘT tin', async () => {
    const may = may5({ teleTraLoi: (lan) => (lan < 3 ? 'MAT_MANG' : 200) });
    may.bamTay([['A', TONG_5]]);
    await raDuoc(may, 3);
    await may.tatChrome();
    await may.chayHet();
    assert.strictEqual(may.tin('A').length, 1);
    assert.match(may.tin('A')[0], /5\.510\.000/);
    assert.deepStrictEqual(rac(may), []);
});

test('⭐⭐⭐ mở Chrome mà CẢ Sell lẫn Telegram chưa vào mạng -> lát sau tự vào đủ cả hai', async () => {
    const may = may5({ teleTraLoi: (lan) => (lan < 2 ? 'MAT_MANG' : 200), ghiTraLoi: (lan) => (lan < 2 ? 503 : 200) });
    may.bamTay([['A', TONG_5]]);
    await raDuoc(may, 3);
    await may.tatChrome();
    await may.chayHet();                                 // không bấm thêm lượt nào, không mở lại lần nào
    assert.strictEqual(may.dongSell('A').length, 1, 'Sell không bao giờ nhận được dòng này');
    assert.strictEqual(may.dongSell('A')[0].so_tien, 5510000);
    assert.strictEqual(may.tin('A').length, 1);
});

test('⭐⭐⭐ đang nhắn lại mà người dùng TỰ SỬA ô bên Sell -> không được ghi đè', async () => {
    const may = may5({ teleTraLoi: (lan) => (lan < 3 ? 500 : 200) });
    may.bamTay([['A', TONG_5]]);
    await raDuoc(may, 3);
    await may.tatChrome();
    await may.chayToi(() => may.cua('goi-tele').length === 1);
    const o = [...may.soSell.values()].find(x => x.dong && x.ma === 'A');
    o.dong.so_tien = 6000000; o.tien = 6000000;                  // người dùng sửa tay
    await may.chayHet();
    assert.strictEqual(may.tin('A').length, 1);
    assert.strictEqual(may.dongSell('A')[0].so_tien, 6000000, 'lần nhắn lại đã đè mất số người dùng sửa');
});

test('⭐⭐ Telegram hỏng mãi -> thôi sau một ngày, không nhắn cả đời, không để rác', async () => {
    const may = may5({ teleTraLoi: () => 401 });
    may.bamTay([['A', TONG_5]]);
    await raDuoc(may, 3);
    await may.tatChrome();
    const dau = may.dh.nay();
    await may.chayHet();
    assert.ok(may.dh.nay() - dau > NhipDo.HAN_NHAN_BU, 'bỏ cuộc quá sớm');
    assert.ok(may.cua('goi-tele').length < 400, 'gọi Telegram ' + may.cua('goi-tele').length + ' lần');
    assert.deepStrictEqual(rac(may), []);
    assert.strictEqual(may.dongSell('A')[0].so_tien, 5510000, 'Telegram hỏng không được kéo theo Sell');
});

test('⭐⭐⭐ Sell sập lúc thu hồi -> nằm hàng chờ, Sell sống lại là vào đủ', async () => {
    let song = false;
    const may = may5({ ghiTraLoi: () => (song ? 200 : 503) });
    may.bamTay([['A', TONG_5]]);
    await raDuoc(may, 3);
    await may.tatChrome();
    await may.chayHet();
    assert.deepStrictEqual(may.dongSell('A'), []);
    assert.strictEqual(may.tin('A').length, 1);
    song = true;
    await may.tatChrome();
    await may.chayHet();
    assert.strictEqual(may.dongSell('A')[0].so_tien, 5510000);
    assert.strictEqual(may.tin('A').length, 1, 'Sell sống lại mà nhắn thêm lần nữa');
});

test('⭐⭐⭐ bấm lượt MỚI sau khi đứt -> đóng lệnh cũ TRƯỚC, và không bắt lượt mới đợi mạng', async () => {
    const may = may5({ treTele: (lan, ma) => (ma === 'A' ? Infinity : 300), coChuong: false });
    may.bamTay([['A', TONG_5]]);
    await raDuoc(may, 3);
    may.tatNen();                                        // nền chết, trang còn sống và đang ra tờ 4
    may.dongTrang(); may.f5();
    await may.dh.chayDen(may.dh.nay() + 3 * PHUT);       // khóa của lượt cũ hết hạn
    const luc = may.dh.nay();
    may.bamTay([['B', 700000]]);
    await may.chayToi(() => may.cua('bat-dau-khach', 'B').length);
    assert.ok(may.dh.nay() - luc < 5 * GIAY, 'lượt mới phải đợi Telegram của lượt cũ');
    await may.chayHet();
    assert.strictEqual(may.dongSell('A')[0].so_tien, 5510000);
    assert.strictEqual(may.dongSell('B')[0].so_tien, 700000);
    assert.strictEqual(may.tin('B').length, 1);
});

test('⭐⭐⭐ nền chết, trang CÒN ĐANG ra tờ, chuông ngó tới -> để yên cho trang làm nốt', async () => {
    const to = Array(40).fill(1000000);
    const may = dungMay({ tien: { A: 1e6 }, coChuong: true, cacTo: () => to, treKho: 4000 });
    const dau = may.dh.nay();
    may.bamTay([['A', 40000000]]);
    await may.chayToi(() => may.hoaDon.length === 3);
    may.tatNen();
    await may.chayHet();
    assert.ok(may.hoaDon[39].luc - dau > (NhipDo.CHUONG_THU_HOI_PHUT + 1) * PHUT,
        'trang làm xong trước khi chuông kêu -> bài này không kiểm được gì');
    assert.strictEqual(may.tienThat('A'), 40000000, 'máy cắt ngang một trang đang làm việc');
    assert.strictEqual(may.dongSell('A')[0].so_tien, 40000000);
    assert.strictEqual(may.tin('A').length, 1);
});

test('⭐⭐ bấm lượt mới trong lúc lượt kia CÒN CHẠY -> bị khóa chặn, không cắt ngang lượt kia', async () => {
    const may = may5();
    may.bamTay([['A', TONG_5]]);
    await raDuoc(may, 2);
    const sau = may.bamTay([['B', 700000]]);
    await may.chayHet();
    assert.strictEqual(sau.kq.dung, true, 'lượt sau đáng lẽ bị khóa chặn');
    assert.strictEqual(may.tienThat('A'), TONG_5);
    assert.strictEqual(may.dongSell('A')[0].so_tien, TONG_5);
});

test('⭐⭐ Chrome tắt HAI lần liên tiếp giữa lúc đang báo lại -> vẫn đúng số, không trùng tin', async () => {
    for (let t = 0; t <= 2000; t += 61) {
        const may = may5();
        may.bamTay([['A', TONG_5]]);
        await raDuoc(may, 3);
        await may.tatChrome();
        await may.dh.chayDen(may.dh.nay() + t);
        await may.tatChrome();
        await may.chayHet();
        assert.strictEqual(may.dongSell('A').length, 1, `tắt lại sau ${t} ms`);
        assert.strictEqual(may.dongSell('A')[0].so_tien, 5510000, `tắt lại sau ${t} ms`);
        assert.ok(dungMotTin(may, 'A'), `tắt lại sau ${t} ms: ${may.tin('A').length} tin`);
    }
});

chay('SỔ TỪNG TỜ — ra tờ nào ghi sổ ngay tờ đó');
