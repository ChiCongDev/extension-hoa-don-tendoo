'use strict';

// ⚠️ TOÀN BỘ FILE NẰM TRONG MỘT PHẠM VI RIÊNG (hàm bọc ngoài).

(function () {

const NhipDo = (typeof module !== 'undefined' && module.exports)
    ? require('../chung/nhipDo') : globalThis.HDT_NhipDo;

// ============================================================================
//  GỌI HỘ — chạy trên trang seller-v4, gọi API Tendoo thay tiến trình nền khi đọc
//  doanh thu. Vì sao phải đi đường này: xem chung/goiQuaTab.js.
//
//  ⛔ CHỈ ĐĂNG NHẬP VÀ ĐỌC TỔNG. Các đường được phép ghim cứng ở đây: phần nền có
//  lỗi tới đâu thì cửa này cũng không phát hành, sửa hay hủy được tờ nào.
//  ⛔ Không ghi log, không cất gì lại: yêu cầu mang mật khẩu đã mã hóa và thẻ.
// ============================================================================

const LOAI_HOI = 'hdt-goi-ho-hoi';
const LOAI_GOI = 'hdt-goi-ho';
const DUOC_PHEP =
    /^https:\/\/apiv[34]\.tendoo\.vn\/(?:user\/v2\/auth\/(?:login|exchange-code)|e-invoice\/v2\/invoices\/summary)$/;

/**
 * @param {{url:string, headers?:object, body?:string, hanMs?:number}} tin
 * @param {typeof fetch} goiMang
 * @returns {Promise<{status:number, than:string} | {loi:'CAM'|'QUA_HAN'|'MAT_MANG'}>}
 */
async function goiHo(tin, goiMang) {
    const url = String((tin && tin.url) || '');
    if (!DUOC_PHEP.test(url)) return { loi: 'CAM' };
    const boHuy = new AbortController();
    const hen = setTimeout(() => boHuy.abort(), Number(tin.hanMs) || NhipDo.HAN_GOI_HO);
    try {
        const r = await goiMang(url, {
            method: 'POST',
            headers: tin.headers || {},
            body: String(tin.body || ''),
            credentials: 'omit',        // thẻ đi theo tiêu đề, không dùng phiên của trang
            signal: boHuy.signal,
        });
        return { status: r.status, than: await r.text() };
    } catch (e) {
        return { loi: e && e.name === 'AbortError' ? 'QUA_HAN' : 'MAT_MANG' };
    } finally {
        clearTimeout(hen);
    }
}

(function ganTaiNghe() {
    const G = globalThis;
    const rt = G.chrome && G.chrome.runtime;
    if (!rt || !rt.onMessage) return;
    rt.onMessage.addListener((tin, nguoiGui, traLoi) => {
        if (!tin || (tin.loai !== LOAI_HOI && tin.loai !== LOAI_GOI)) return false;
        // Chỉ nghe chính extension này.
        if (!nguoiGui || nguoiGui.id !== rt.id) return false;
        if (tin.loai === LOAI_HOI) { traLoi({ sanSang: true }); return false; }
        goiHo(tin, (u, o) => G.fetch(u, o)).then(traLoi);
        return true;
    });
})();

const API = { goiHo, DUOC_PHEP, LOAI_HOI, LOAI_GOI };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
if (typeof globalThis !== 'undefined') globalThis.HDT_GoiHo = API;

})();
