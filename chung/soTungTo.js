'use strict';

// ============================================================================
//  SỔ TỪNG TỜ — ra tờ nào ghi xuống đĩa ngay tờ đó. Chủ dự án duyệt 26/12/2026.
//
//  VẤN ĐỀ. Một khách có thể ra nhiều hóa đơn, mà trang Tendoo chỉ kể kết quả ĐÚNG
//  MỘT LẦN, sau tờ cuối cùng. Trang bị tải lại, bị đóng, hay Chrome tắt giữa chừng
//  thì không còn ai kể: ba tờ đã lên cơ quan thuế mà Sell đếm 0 đồng, Telegram nói
//  "KHÔNG RÕ" không kèm một chữ lý do, hoặc im hẳn. Tải lại extension còn tệ hơn:
//  trang Tendoo vẫn chạy tiếp và ra nốt mọi tờ còn lại, không ai hay biết.
//
//  CÁCH GIẢI. Mỗi lệnh có hai mẩu giấy trong kho của extension:
//
//      PHIẾU  tiến trình nền ghi, trang Tendoo CHỈ ĐỌC. Khách nào, bao nhiêu tiền,
//             số liệu ngày nào, và lệnh còn mở hay đã đóng.
//      SỔ     trang Tendoo ghi, tiến trình nền CHỈ ĐỌC. Đã ra mấy tờ, bao nhiêu
//             tiền, và đang bấm tờ nào.
//
//  ⚠️ MỖI MẨU ĐÚNG MỘT NGƯỜI GHI. Kho của Chrome không có phép "đọc rồi ghi" trọn
//  gói, hai bên cùng sửa một mẩu là sớm muộn đè mất phần của nhau. Cũng vì thế mà
//  không ghi vào sổ ghi dấu (soGhiDau.js): mỗi bản đang mở của nó giữ cả cuốn trong
//  bộ nhớ rồi ghi đè nguyên cuốn.
//
//      TRƯỚC KHI BẤM   (trang)   ghi "đang bấm tờ k"  ->  rồi đọc phiếu
//      KHI KẾT LUẬN    (nền)     đóng phiếu           ->  rồi đọc sổ
//
//  ⛔ GIỮ ĐÚNG THỨ TỰ ẤY. Bên nào cũng GHI PHẦN MÌNH TRƯỚC RỒI MỚI ĐỌC PHẦN KIA, nên
//  không có khe nào lọt: hoặc trang thấy phiếu đã đóng và không bấm, hoặc nền thấy
//  "đang bấm tờ k" và nói thẳng tờ ấy KHÔNG RÕ. Đảo một bên là có tờ ra mà không ai
//  biết.
//
//  ⛔ GHI KHÔNG ĐƯỢC THÌ KHÔNG BẤM. Thà thiếu một tờ (người dùng thấy tin báo rồi
//  xuất tay) còn hơn một tờ đã lên cơ quan thuế mà không sổ nào có.
//
//  CÒN LẠI ĐÚNG MỘT CHỖ KHÔNG BIẾT: tờ đang bấm dở đúng lúc đứt. Máy gọi tên tờ ấy
//  ra, kèm số tiền, để người dùng mở Tendoo xem một tờ thay vì dò cả loạt.
// ============================================================================

(function () {

const NhipDo = (typeof module !== 'undefined' && module.exports)
    ? require('./nhipDo') : globalThis.HDT_NhipDo;

const DAU_PHIEU = 'hdt-tung-to-phieu-';
const DAU_SO = 'hdt-tung-to-so-';
const SO_LAN_THU = 3;

/** Vì sao đứt. Câu này đi thẳng vào tin Telegram và cột lý do bên Sell. */
const VI_SAO = {
    MAT_TRANG: 'trang Tendoo bị đóng, tải lại hoặc chuyển sang trang khác giữa chừng',
    MAY_TAT: 'Chrome hoặc extension bị tắt giữa chừng',
};

const tien = (n) => Number(n || 0).toLocaleString('vi-VN');
const hoaDau = (chu) => chu.charAt(0).toUpperCase() + chu.slice(1);

/**
 * Gọi kho, hỏng thì thử lại vài lần. KHÔNG BAO GIỜ ném.
 *
 * `lam` được gọi BÊN TRONG khối bắt lỗi: trang đã mất extension thì chính lời gọi
 * `chrome.storage` ném ngay, chưa kịp trả về lời hứa nào.
 */
async function goiKho(lam) {
    for (let lan = 1; ; lan++) {
        let hen;
        try {
            const giaTri = await Promise.race([
                lam(),
                new Promise((_, hong) => {
                    hen = setTimeout(() => hong(new Error('kho không trả lời')), NhipDo.HAN_GHI_SO);
                }),
            ]);
            return { ok: true, giaTri };
        } catch (e) {
            if (lan >= SO_LAN_THU) return { ok: false };
        } finally {
            clearTimeout(hen);
        }
        await new Promise(r => setTimeout(r, NhipDo.NHIP_GHI_LAI_SO));
    }
}

// ── PHÍA TRANG TENDOO ───────────────────────────────────────────────────────

/**
 * Chỉ giữ những con số mà tầng trên dùng để báo tiền. Bỏ tên hàng, tên tài khoản và
 * mã cửa hàng: sổ này không cần, mà để lại trên đĩa thì thừa.
 */
const O_CAN_GIU = ['tong', 'mucTieu', 'lech', 'soCai', 'soLoai', 'soHoaDon',
                   'soHoaDonTheoKeHoach', 'daBamThanhToan', 'daBoQuaThue'];
const rutGon = (ketQua) => Object.fromEntries(O_CAN_GIU.map(o => [o, ketQua[o]]));

/**
 * @param {object} kho  chrome.storage.local
 * @param {string} id   mã lệnh
 */
function taoPhiaTrang(kho, id) {
    const oPhieu = DAU_PHIEU + id, oSo = DAU_SO + id;
    let daRaToiGio = null;          // kết quả gộp của những tờ đã ra, tính tới lúc này

    const ghi = (them) => goiKho(() => kho.set({
        [oSo]: { luc: Date.now(), ketQua: daRaToiGio, dangBam: null, xongHet: false, ...them },
    }));
    const TU_CHOI = {
        ok: false, ma: 'MAT_LIEN_LAC',
        thongBao: 'Trang Tendoo mất liên lạc với extension (extension vừa bị tải lại hoặc tắt?) '
            + 'nên không ghi sổ được. Máy KHÔNG bấm thêm tờ nào.',
    };

    return {
        /**
         * GỌI NGAY TRƯỚC KHI BẤM. `ok: false` thì TUYỆT ĐỐI không được bấm.
         * @param {{thu:number, tong:number, soTo:number}} to  tờ thứ mấy, bao nhiêu tiền, trên mấy tờ
         */
        async sapBam(to) {
            if (!(await ghi({ dangBam: to })).ok) return TU_CHOI;
            const phieu = await goiKho(async () => (await kho.get(oPhieu))[oPhieu]);
            if (phieu.ok && phieu.giaTri && !phieu.giaTri.dong) return { ok: true };
            // Không bấm nữa thì gỡ lời khai "đang bấm" vừa ghi, kẻo tờ này bị kể oan
            // là không rõ. Phiếu đã mất hẳn = lệnh đã báo xong, đừng để lại rác.
            if (phieu.ok && !phieu.giaTri) await goiKho(() => kho.remove(oSo));
            else await ghi({});
            return TU_CHOI;
        },

        /** GỌI NGAY SAU KHI một tờ ra xong. `ketQua` gộp MỌI tờ đã ra của khách này. */
        async daRa(ketQua, xongHet) {
            daRaToiGio = rutGon(ketQua);
            return (await ghi({ xongHet })).ok ? { ok: true } : TU_CHOI;
        },
    };
}

// ── KẾT LUẬN ────────────────────────────────────────────────────────────────

/**
 * Lượt đã đứt. Từ cuốn sổ nói ra điều CHẮC CHẮN, đúng hình mà trang Tendoo vẫn trả
 * cho hàng đợi — nên mọi tầng phía sau (sổ ghi dấu, Sell, Telegram) không phải biết
 * là có chuyện đứt.
 *
 * ⚠️ `KHONG_RO` CHỈ DÀNH CHO tờ đang bấm dở. Không bấm dở tờ nào thì máy BIẾT RÕ là
 * chưa ra thêm gì, và nói "không rõ" là bắt người dùng đi dò oan.
 *
 * Trừ một cảnh: MẤT ĐIỆN. Chrome chỉ đưa bản ghi cho Windows chứ không ép xuống đĩa
 * (đo 26/12/2026: 0,2 ms một lần ghi, ép xuống đĩa thì phải 0,4 ms). Chrome chết thì
 * không mất gì, máy phụt tắt thì có thể mất vài giây cuối. Không có cách nào biết máy
 * vừa mất điện hay không, nên nói thẳng điều kiện ấy ra.
 */
function ketLuan(so, viSao) {
    const { ketQua, dangBam, xongHet } = so || {};
    if (xongHet) return { ok: true, ketQua };

    const chu = ketQua
        ? `Đã phát hành ${ketQua.soHoaDon}/${ketQua.soHoaDonTheoKeHoach} hóa đơn `
          + `(${tien(ketQua.tong)}) rồi dừng: ${viSao}`
        : hoaDau(viSao);
    if (dangBam) {
        return {
            ok: false, ma: 'KHONG_RO', ketQua,
            thongBao: `${chu}, đúng lúc đang bấm tờ thứ ${dangBam.thu}/${dangBam.soTo} `
                + `(${tien(dangBam.tong)}) — KHÔNG RÕ tờ ấy đã ra hay chưa. Hãy mở Tendoo kiểm tra.`,
        };
    }
    return {
        ok: false, ma: 'TAB_KHONG_TRA_LOI', ketQua,
        thongBao: `${chu}. ` + (ketQua ? 'Những tờ còn lại CHƯA bấm.'
            : 'CHƯA bấm Thanh toán tờ nào, chưa ra hóa đơn nào.')
            + (viSao === VI_SAO.MAY_TAT ? ' Riêng khi máy vừa MẤT ĐIỆN đột ngột thì hãy mở '
                + 'Tendoo đối chiếu lại: vài giây cuối có thể chưa kịp ghi.' : ''),
    };
}

// ── PHÍA TIẾN TRÌNH NỀN ─────────────────────────────────────────────────────

/**
 * @param {object} kho    chrome.storage.local
 * @param {string} phien  mã của LẦN CHẠY NÀY của tiến trình nền. Phiếu mang mã khác
 *                        nghĩa là người mở nó đã chết, không còn ai lo cho lệnh ấy.
 */
function taoPhiaNen(kho, phien) {
    const doc = async (id) => {
        const k = await kho.get([DAU_PHIEU + id, DAU_SO + id]);
        return { phieu: k[DAU_PHIEU + id] || null, so: k[DAU_SO + id] || null };
    };
    const ghiPhieu = (phieu) => goiKho(() => kho.set({ [DAU_PHIEU + phieu.id]: phieu }));
    const xoa = (id) => goiKho(() => kho.remove([DAU_PHIEU + id, DAU_SO + id]));
    // `getKeys` có từ Chrome 130. Bản cũ hơn thì đọc cả kho rồi lấy tên ô.
    const cacKhoa = async () => (typeof kho.getKeys === 'function'
        ? kho.getKeys() : Object.keys(await kho.get(null)));

    return {
        doc, ghiPhieu, xoa,

        /** MỞ PHIẾU, trước mọi việc với khách này. Hỏng thì không được làm khách này. */
        mo: (lenh, ngay) => ghiPhieu({
            id: lenh.id, maKH: lenh.maKH, tenKH: lenh.tenKH, soTien: lenh.soTien,
            soTienDat: lenh.soTienDat, ngayCuoiTuChon: lenh.ngayCuoiTuChon,
            ngay: ngay || null, phien, moLuc: Date.now(), dong: false,
        }),

        /**
         * MẤT LIÊN LẠC VỚI TRANG: đóng phiếu, RỒI MỚI đọc sổ và kết luận.
         *
         * Trang tưởng đã mất vẫn có thể sống lại (bấm Back sau khi chuyển trang), và
         * nó sẽ chạy tiếp từ chỗ đang dở. Phiếu đóng rồi thì nó không bấm nữa.
         */
        async chot(id, viSao) {
            try {
                const { phieu } = await doc(id);
                if (phieu && !(await ghiPhieu({ ...phieu, dong: true })).ok) throw new Error();
                return ketLuan((await doc(id)).so, viSao);
            } catch (e) {
                return { ok: false, ma: 'KHONG_RO',
                         thongBao: `${hoaDau(viSao)}, và không đọc được sổ từng tờ — KHÔNG RÕ đã `
                             + 'ra tờ nào. Hãy mở Tendoo kiểm tra.' };
            }
        },

        /**
         * ĐÓNG những lệnh mồ côi: người mở phiếu đã chết nên không ai báo kết quả.
         *
         * @param {boolean} ngay  đóng ngay, khỏi xem lệnh đã im lâu chưa. Dùng khi Chrome
         *        hay extension vừa khởi động lại (trang cũ không bấm được nữa), và khi một
         *        lượt mới sắp dùng chính tab ấy. Ngoài hai lúc đó phải ĐỢI IM LÂU: Chrome
         *        có thể tắt riêng tiến trình nền trong khi trang Tendoo vẫn đang xuất nốt
         *        cho khách, và mỗi tờ nó ra vẫn được ghi đủ.
         * @returns {Promise<string[]>} mã những lệnh cần báo
         */
        async dongMoCoi(ngay) {
            const khoa = await cacKhoa();
            const ma = (dau) => khoa.filter(k => k.startsWith(dau)).map(k => k.slice(dau.length));
            const coPhieu = ma(DAU_PHIEU);
            // Sổ không còn phiếu: lệnh đã báo xong mà trang còn ghi thêm một nhịp.
            for (const id of ma(DAU_SO)) if (!coPhieu.includes(id)) await xoa(id);

            const ra = [];
            for (const id of coPhieu) {
                const { phieu, so } = await doc(id);
                if (!phieu || phieu.phien === phien) continue;
                if (!phieu.dong) {
                    const im = Date.now() - Math.max(phieu.moLuc, so ? so.luc : 0);
                    if (!ngay && im < NhipDo.HAN_COI_LA_DUT) continue;
                    if (!(await ghiPhieu({ ...phieu, dong: true })).ok) continue;
                }
                ra.push(id);
            }
            return ra;
        },

        /** Còn phiếu nào chưa xong việc không, kể cả của lượt đang chạy. */
        conPhieu: async () => (await cacKhoa()).some(k => k.startsWith(DAU_PHIEU)),
    };
}

const API = { taoPhiaTrang, taoPhiaNen, ketLuan, VI_SAO, DAU_PHIEU, DAU_SO };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
if (typeof globalThis !== 'undefined') globalThis.HDT_SoTungTo = API;

})();
