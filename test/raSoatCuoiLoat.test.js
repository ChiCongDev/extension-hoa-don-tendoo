'use strict';

// ============================================================================
//  BƯỚC RÀ LẠI CUỐI LOẠT — chủ dự án duyệt sửa 26/12/2026.
//
//  Xong mỗi khách, máy bắn đi một chuỗi việc chạy nền: ghi Sell -> đọc số quý ->
//  nhắn Telegram. Hết loạt thì rà lại một lượt để gửi bù tin nào hỏng.
//
//  Từ 19/08 tới bản 2.45.1, bước rà chạy NGAY khi khách cuối vừa xong, tức là
//  chạy song song với chuỗi của chính khách ấy. Hai hậu quả:
//    · MẤT TIN  — bước rà thấy khách cuối "đã báo" (dấu đặt trước khi gửi) nên bỏ
//                 qua; lát sau tin ấy gửi hỏng, dấu được gỡ, mà không còn ai gửi lại.
//    · TRÙNG TIN — hai bên cùng mở sổ "đã báo" trong một khoảnh khắc, cùng thấy
//                 chưa ai báo, cùng gửi.
//  Loạt chỉ có MỘT khách thì khách ấy luôn là khách cuối, nên lần nào cũng dính.
//
//  ⚠️ VÌ SAO KHÔNG SOI CHỮ TRONG MÃ. Lỗi này nằm ở THỨ TỰ THỜI GIAN giữa hai
//  chuỗi việc, nhìn từng dòng thì dòng nào cũng đúng. Nên ở đây chạy thật cả lượt
//  (bấm tay và hẹn giờ) qua background.js, cầu nối, hàng đợi và sổ ghi dấu thật;
//  chỉ giả Tendoo, Sell, Telegram và ĐỒNG HỒ. Đồng hồ ảo cho phép xếp hai chuỗi
//  lệch nhau đúng từng mili-giây, lần nào chạy cũng ra một kết quả.
// ============================================================================

const assert = require('node:assert');
const { test, ghiChu, chay } = require('./chay');
const NhipDo = require('../chung/nhipDo');
const { dungMay, cham, GIAY } = require('./mayNenGiaLap');

const quy = (chu) => (/Quý tháng 10-11-12: ([\d.]+)/.exec(chu) || [])[1];

/** Đúng MỘT tin cho khách, và số quý trong tin đúng từng đồng. */
function phaiDungMotTin(may, ma, tongQuy, viSao) {
    const ds = may.tin(ma);
    assert.strictEqual(ds.length, 1, `khách ${ma} nhận ${ds.length} tin — ${viSao}`);
    assert.match(ds[0], /✅ Đã xuất hóa đơn/);
    assert.strictEqual(quy(ds[0]), cham(tongQuy), `khách ${ma}: sai số quý`);
}

// ════════════════════════════════════════════════════════════════════════════
ghiChu('── MẤT TIN: Telegram hỏng đúng tin của khách cuối ──');

for (const [ten, cachHong] of [['Telegram trả lỗi 500', 500], ['mất mạng', 'MAT_MANG']]) {
    test(`⭐⭐⭐ loạt MỘT khách, ${ten} lần đầu -> tin vẫn phải tới, đúng một lần`, async () => {
        const may = dungMay({ tien: { A: 5000000 }, teleTraLoi: (lan) => (lan === 0 ? cachHong : 200) });
        may.bamTay([['A', 700000]]);
        await may.chayHet();
        phaiDungMotTin(may, 'A', 5700000, 'tin hỏng lần đầu mà không ai gửi bù');
    });
}

test('⭐⭐⭐ loạt BA khách, tin khách CUỐI hỏng -> vẫn đủ ba tin', async () => {
    const may = dungMay({ tien: { A: 1e6, B: 2e6, C: 3e6 }, teleTraLoi: (lan) => (lan === 2 ? 500 : 200) });
    may.bamTay([['A', 1000], ['B', 2000], ['C', 3000]]);
    await may.chayHet();
    phaiDungMotTin(may, 'A', 1001000, '');
    phaiDungMotTin(may, 'B', 2002000, '');
    phaiDungMotTin(may, 'C', 3003000, 'tin hỏng của khách cuối không ai gửi bù');
});

test('⭐⭐⭐ HAI chuỗi cùng chạy dở, chuỗi trước xong sớm -> vẫn phải đợi chuỗi sau', async () => {
    // Khách cuối làm nhanh (1 giây) nên lúc hết loạt thì tin của A cũng chưa gửi
    // xong. Đợi mỗi A, hoặc ai xong trước thì thôi, là tin hỏng của B lại mất.
    let hongB = 0;
    const may = dungMay({ tien: { A: 1e6, B: 2e6 },
        treXuLy: (lan) => (lan === 0 ? 8 * GIAY : GIAY),
        treTele: (lan, ma) => (ma === 'A' ? 3 * GIAY : 6 * GIAY),
        teleTraLoi: (lan, ma) => (ma === 'B' && hongB++ === 0 ? 500 : 200) });
    may.bamTay([['A', 1000], ['B', 2000]]);
    await may.chayHet();
    assert.ok(may.cua('tin', 'A')[0].luc > may.cua('xong-khach', 'B')[0].luc,
        'tin của A đã xong trước khi hết loạt — bài kiểm dựng sai, không có gì chồng nhau');
    phaiDungMotTin(may, 'A', 1001000, '');
    phaiDungMotTin(may, 'B', 2002000, 'chỉ đợi một chuỗi rồi rà lại, chuỗi kia hỏng sau đó là mất');
});

test('⭐⭐⭐ lượt HẸN GIỜ cũng vậy — lúc ấy không có ai ngồi xem', async () => {
    const may = dungMay({ tien: { A: 5000000 }, teleTraLoi: (lan) => (lan === 0 ? 500 : 200) });
    Object.assign(may.kho['hdt-cai-dat-bang-thu'], { henGio: { bat: true, moc: [], urlBang: '',
        khach: [{ maKH: 'A', tenKH: 'Khach A', soTienNgay: 700000, mocTien: '18:00',
                  batHeThong: false, batTuChon: true }] } });
    may.chuong('18:00');
    await may.chayHet();
    assert.strictEqual(may.cua('xong-khach').length, 1, 'lượt hẹn giờ không chạy — bài kiểm dựng sai');
    phaiDungMotTin(may, 'A', 5700000, 'lượt không người trông mà mất tin là không ai biết hóa đơn đã ra');
});

ghiChu('── TRÙNG TIN: hai bên cùng mở sổ "đã báo" ──');

test('⭐⭐⭐ quét MỌI độ lệch 0–80 ms giữa hai chuỗi -> không bao giờ nhắn hai lần', async () => {
    // Trùng chỉ xảy ra khi hai chuỗi lệch nhau vài mili-giây, nên thử một độ
    // lệch là gần như chắc chắn trượt. Kho Chrome để chậm 5 ms cho khe hở lộ ra.
    const trung = [];
    for (let lech = 0; lech <= 80; lech++) {
        const may = dungMay({ tien: { A: 5000000 }, treKho: 5, treXuLy: () => 100,
                              treGhi: (lan) => (lan === 0 ? 300 + lech : 300) });
        may.bamTay([['A', 700000]]);
        await may.chayHet();
        if (may.tin('A').length !== 1) trung.push(`${lech}ms: ${may.tin('A').length} tin`);
    }
    assert.deepStrictEqual(trung, [], 'một hóa đơn mà nhắn hai tin -> tưởng xuất hai lần');
});

ghiChu('── ĐỢI CÓ GIỚI HẠN: một chuỗi treo không được kéo cả lượt treo theo ──');

const HAN = NhipDo.HAN_DOI_BAO_CUOI_LOAT;

test('⭐⭐⭐ khách cuối treo ở Sell -> hết hạn thì vẫn gửi bù, và cả lượt vẫn kết thúc', async () => {
    // A: Telegram hỏng lần đầu. B (khách cuối): lần đọc số quý không bao giờ về.
    const may = dungMay({ tien: { A: 1e6, B: 2e6 }, treDoc: (lan) => (lan === 1 ? Infinity : 500),
                          teleTraLoi: (lan) => (lan === 0 ? 500 : 200) });
    const luot = may.bamTay([['A', 1000], ['B', 2000]]);
    await may.chayHet();
    assert.ok(luot.kq, 'đợi mãi một chuỗi treo -> trang Sell quay vòng không bao giờ xong');
    phaiDungMotTin(may, 'A', 1001000, 'tin hỏng của khách trước bị chuỗi treo của khách sau chặn mất');
    phaiDungMotTin(may, 'B', 2002000, 'khách treo giữa chừng thì bước rà phải nhắn thay');
    const xong = may.cua('xong-khach', 'B')[0].luc;
    assert.ok(luot.luc - xong <= HAN + 3 * GIAY, `đợi tới ${(luot.luc - xong) / GIAY} giây`);
});

test('⭐⭐ chuỗi treo của loạt TRƯỚC không làm loạt SAU phải đợi thêm lần nữa', async () => {
    const may = dungMay({ tien: { A: 1e6, B: 2e6 }, treDoc: (lan) => (lan === 0 ? Infinity : 500) });
    may.bamTay([['A', 1000]]);
    await may.chayHet();
    const luot = may.bamTay([['B', 2000]]);
    await may.chayHet();
    phaiDungMotTin(may, 'B', 2002000, '');
    assert.ok(luot.luc - may.cua('xong-khach', 'B')[0].luc < 5 * GIAY,
        'loạt sau vẫn ngồi đợi chuỗi treo của loạt trước');
});

test('⭐⭐ hạn đợi phải ngắn hơn 30 giây — quá mức ấy Chrome tắt tiến trình nền', () => {
    assert.ok(HAN >= 10 * GIAY, 'ngắn quá thì Sell hơi chậm là bỏ cuộc, lại mất tin như cũ');
    assert.ok(HAN <= 25 * GIAY, 'sát 30 giây thì Chrome tắt máy trước khi kịp gửi bù');
});

ghiChu('── KHÔNG ĐƯỢC LÀM CHẬM THỨ KHÁC ──');

test('⭐⭐⭐ khách sau KHÔNG phải đợi chuỗi của khách trước', async () => {
    // Cả chuỗi của A mất 24 giây. Đợi ở đây là chậm chính việc xuất hóa đơn.
    const may = dungMay({ tien: { A: 1e6, B: 2e6 }, treGhi: () => 8 * GIAY, treDoc: () => 8 * GIAY,
                          treTele: () => 8 * GIAY });
    may.bamTay([['A', 1000], ['B', 2000]]);
    await may.chayHet();
    const cach = may.cua('bat-dau-khach', 'B')[0].luc - may.cua('xong-khach', 'A')[0].luc;
    assert.ok(cach < GIAY, `khách sau phải đợi ${cach} ms`);
});

test('⭐⭐ lịch sử và lần ghi Sell cuối loạt KHÔNG đợi Telegram', async () => {
    // Đó là bằng chứng hóa đơn đã ra. Chrome tắt giữa lúc đợi tin nhắn thì hai thứ
    // này phải xong từ trước rồi.
    const may = dungMay({ tien: { A: 5000000 }, treTele: (lan) => (lan === 0 ? Infinity : 300) });
    may.bamTay([['A', 700000]]);
    await may.chayHet();
    const xong = may.cua('xong-khach')[0].luc;
    assert.ok(may.cua('ghi-lich-su')[0].luc - xong < 200, 'lịch sử phải đợi tin nhắn');
    assert.strictEqual(may.cua('goi-ghi').length, 2);
    assert.ok(may.cua('goi-ghi')[1].luc - xong < 200, 'lần ghi Sell cuối loạt phải đợi tin nhắn');
});

test('⭐⭐ mọi thứ êm -> trang Sell báo xong chậm thêm nhiều nhất bằng thời gian gửi tin', async () => {
    const may = dungMay({ tien: { A: 5000000 } });
    const luot = may.bamTay([['A', 700000]]);
    await may.chayHet();
    phaiDungMotTin(may, 'A', 5700000, '');
    // Chuỗi của khách: 500 + 500 + 300 ms. Rà lại: đọc Sell 500 ms.
    assert.ok(luot.luc - may.cua('xong-khach')[0].luc < 2.2 * GIAY,
        `chậm ${luot.luc - may.cua('xong-khach')[0].luc} ms`);
});

test('⭐⭐ lượt không chạy được khách nào -> báo NGAY, không có gì để đợi', async () => {
    const may = dungMay({ tien: { A: 5000000 },
        tabTraLoi: (tin) => (tin.loai === 'hdt-hoi-san-sang' ? { sanSang: false, thieu: [] } : undefined) });
    const dau = may.dh.nay();
    may.bamTay([['A', 700000]]);
    await may.chayHet();
    const tin = may.cua('tin');
    assert.strictEqual(tin.length, 1);
    assert.match(tin[0].chu, /Cả lượt KHÔNG chạy/);
    assert.ok(tin[0].luc - dau < 3 * GIAY, 'lượt hỏng mà báo muộn');
});

// ════════════════════════════════════════════════════════════════════════════
ghiChu('── KHÁCH RA DỞ: lần ghi Sell cuối loạt KHÔNG được đè mất tiền đã ra ──');

// Chủ dự án duyệt sửa 26/12/2026. Khách cần 8.000.000, máy chẻ thành 6 tờ, ra được
// 4 tờ (5.400.000) rồi hỏng hoặc treo. Bốn tờ ấy không rút lại được.
//
// Đường ghi NGAY SAU MỖI KHÁCH báo đúng 5.400.000 từ 18/08. Đường ghi LẠI CUỐI LOẠT
// thì tới bản 2.45.2 vẫn gửi "lỗi 8.000.000" với CÙNG mã lệnh, nên Sell đè mất dòng
// đúng và đếm 0 đồng. Tin gửi bù thì nói "KHÔNG xuất được" — ai tin là xuất trùng.
const raDo = (ma) => ({
    ok: false, ma, thongBao: 'Đã phát hành 4/6 hóa đơn (5.400.000) rồi dừng: kho hết hàng.',
    ketQua: { daBamThanhToan: true, tong: 5400000, soHoaDon: 4, soHoaDonTheoKeHoach: 6 },
});
const RA_DO = [['HỎNG', 'KHONG_DU_HANG', 'dừng'], ['TREO', 'KHONG_RO', 'treo']];

/** Sell đếm đủ 5.400.000, và khách nhận đúng MỘT tin nói đúng chuyện đã xảy ra. */
function phaiDungPhanDaRa(may, ma, nen, chu) {
    const ds = may.dongSell(ma);
    assert.strictEqual(ds.length, 1, `khách ${ma} có ${ds.length} dòng bên Sell`);
    assert.deepStrictEqual([ds[0].ket_qua, ds[0].so_tien], ['RA_HOA_DON', 5400000],
        'Sell mất số tiền đã ra thật');
    assert.match(ds[0].ly_do, new RegExp(`^Ra 4 hóa đơn rồi ${chu}\\. .*kho hết hàng`),
        'ra dở mà không nói vì sao dừng');
    const tin = may.tin(ma);
    assert.strictEqual(tin.length, 1, `khách ${ma} nhận ${tin.length} tin`);
    assert.match(tin[0], /^✅ Đã xuất hóa đơn/, 'đã ra 4 tờ mà nhắn là không xuất được');
    assert.match(tin[0], /Số tiền: 5\.400\.000đ \(định xuất 8\.000\.000đ\)/);
    assert.match(tin[0], new RegExp(`⚠ Ra 4 hóa đơn rồi ${chu}`));
    assert.strictEqual(quy(tin[0]), cham(nen + 5400000), 'số quý trong tin thiếu phần đã ra');
}

for (const [ten, ma, chu] of RA_DO) {
    for (const khach of ['A', 'B']) {
        test(`⭐⭐⭐ ra 4/6 tờ rồi ${ten}, khách ${khach === 'A' ? 'ĐẦU' : 'CUỐI'} loạt -> Sell vẫn đếm đủ`, async () => {
            const may = dungMay({ tien: { A: 1e6, B: 2e6 },
                                  raKhach: (l) => (l.maKH === khach ? raDo(ma) : null) });
            may.bamTay([['A', 8e6], ['B', 8e6]]);
            await may.chayHet();
            phaiDungPhanDaRa(may, khach, khach === 'A' ? 1e6 : 2e6, chu);
            // Khách kia ra trọn vẹn thì không được suy suyển gì.
            const kia = khach === 'A' ? 'B' : 'A';
            phaiDungMotTin(may, kia, (kia === 'A' ? 1e6 : 2e6) + 8e6, '');
            assert.deepStrictEqual(may.dongSell(kia).map(d => [d.ket_qua, d.so_tien, d.ly_do]),
                [['RA_HOA_DON', 8e6, '']]);
        });
    }

    test(`⭐⭐⭐ ra 4/6 tờ rồi ${ten}, tin đầu gửi hỏng -> tin gửi BÙ cũng phải nói đúng`, async () => {
        const may = dungMay({ tien: { A: 1e6 }, raKhach: () => raDo(ma),
                              teleTraLoi: (lan) => (lan === 0 ? 500 : 200) });
        may.bamTay([['A', 8e6]]);
        await may.chayHet();
        phaiDungPhanDaRa(may, 'A', 1e6, chu);
    });
}

test('⭐⭐⭐ lượt HẸN GIỜ ra dở cũng vậy', async () => {
    const may = dungMay({ tien: { A: 1e6 }, raKhach: () => raDo('KHONG_DU_HANG') });
    Object.assign(may.kho['hdt-cai-dat-bang-thu'], { henGio: { bat: true, moc: [], urlBang: '',
        khach: [{ maKH: 'A', tenKH: 'Khach A', soTienNgay: 8e6, mocTien: '18:00',
                  batHeThong: false, batTuChon: true }] } });
    may.chuong('18:00');
    await may.chayHet();
    phaiDungPhanDaRa(may, 'A', 1e6, 'dừng');
    assert.strictEqual(may.dongSell('A')[0].kieu_xuat, 'tu_chon', 'tiền rơi sang cột khác');
});

test('⭐⭐⭐ một khách HAI lệnh trong lượt (hệ thống + tự chọn) -> mỗi lệnh đúng số của nó', async () => {
    // Lịch sử chỉ giữ MỘT dòng cho mỗi khách nên hai lệnh bị trộn ô vào nhau. Lấy
    // nhầm số của lệnh kia thì Sell đếm sai mà nhìn dòng nào cũng thấy hợp lý.
    const KQ = { tron: null, loi: { ok: false, ma: 'KHONG_DU_HANG', thongBao: 'hết hàng' },
                 doLoi: raDo('KHONG_DU_HANG'), doTreo: raDo('KHONG_RO') };
    const daRa = (k, t) => (k === 'tron' ? t : KQ[k].ketQua ? 5400000 : 0);
    for (const a of Object.keys(KQ)) {
        for (const b of Object.keys(KQ)) {
            let lan = 0;
            const may = dungMay({ tien: { A: 0 }, raKhach: () => KQ[[a, b][lan++]] });
            may.bamTay([['A', 8e6], ['A', 7e6]]);
            await may.chayHet();
            assert.deepStrictEqual(
                may.dongSell('A').map(d => (d.ket_qua === 'RA_HOA_DON' ? d.so_tien : 0)),
                [daRa(a, 8e6), daRa(b, 7e6)], `lệnh đầu "${a}", lệnh sau "${b}"`);
        }
    }
});

test('⭐⭐ Sell sập suốt lượt -> hàng chờ gửi bù giữ dòng ĐÚNG, không phải dòng "lỗi"', async () => {
    const may = dungMay({ tien: { A: 1e6 }, raKhach: () => raDo('KHONG_DU_HANG'), ghiTraLoi: () => 500 });
    may.bamTay([['A', 8e6]]);
    await may.chayHet();
    assert.deepStrictEqual(may.kho['hdt-cho-gui-sell'].map(d => [d.ket_qua, d.so_tien]),
        [['RA_HOA_DON', 5400000]]);
});

test('⭐⭐⭐ CHƯA ra tờ nào -> vẫn là LỖI / TREO như cũ, không được khai khống', async () => {
    for (const [ma, ket, dau] of [['KHONG_DU_HANG', 'LOI', /^❌ KHÔNG xuất được/],
                                  ['KHONG_RO', 'TREO', /^⚠️ KHÔNG RÕ/]]) {
        const may = dungMay({ tien: { A: 1e6 },
                              raKhach: () => ({ ok: false, ma, thongBao: 'không bấm được' }) });
        may.bamTay([['A', 8e6]]);
        await may.chayHet();
        assert.deepStrictEqual(may.dongSell('A').map(d => [d.ket_qua, d.so_tien, d.ly_do]),
            [[ket, 8e6, 'không bấm được']]);
        assert.strictEqual(may.tin('A').length, 1);
        assert.match(may.tin('A')[0], dau);
        assert.strictEqual(quy(may.tin('A')[0]), cham(1e6));
    }
});

test('⭐⭐ LỊCH SỬ giữ nguyên nếp cũ: khách ra dở vẫn hiện là lỗi, kèm số định xuất', async () => {
    // Lịch hẹn giờ đọc lịch sử để biết hôm nay chạy cho khách chưa, và màn lịch sử tô
    // đỏ khách này để người dùng đi xử lý nốt phần còn thiếu. Chỉ sửa dòng GỬI ĐI.
    const may = dungMay({ tien: { A: 1e6 }, raKhach: () => raDo('KHONG_DU_HANG') });
    may.bamTay([['A', 8e6]]);
    await may.chayHet();
    const { maLenh, ...k } = may.kho['hdt-lich-su-chay'][0].khach[0];
    assert.ok(maLenh);
    assert.deepStrictEqual(k, { maKH: 'A', tenKH: 'Khach A', ket: 'LOI', soTien: 8e6, soTienDat: 0,
        maLoi: 'KHONG_DU_HANG', chiTiet: raDo('').thongBao });
});

chay('BƯỚC RÀ LẠI CUỐI LOẠT');
