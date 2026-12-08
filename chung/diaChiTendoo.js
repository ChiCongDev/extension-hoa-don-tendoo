'use strict';

// ⚠️ TOÀN BỘ FILE NẰM TRONG MỘT PHẠM VI RIÊNG (hàm bọc ngoài).

(function () {

// ============================================================================
//  ĐỊA CHỈ TENDOO — mọi tên miền của Tendoo, để ở ĐÚNG MỘT CHỖ
//
//  ⚠️ CA HỎNG THẬT 03/12/2026. Tendoo bắt đầu đẩy phiên từ seller-v3 sang
//  seller-v4. Chữ "v3" lúc ấy rải ở nhiều file, nên máy không nhận ra trang đăng
//  nhập mới, kết luận "tab câm", và MỌI lượt đều hỏng. Nay thêm một thế hệ chỉ
//  phải sửa CAC_THE_HE dưới đây và manifest.json (có bài kiểm canh hai nơi khớp).
//
//  ⛔ LIỆT KÊ TỪNG THẾ HỆ, KHÔNG dùng *.tendoo.vn. Đây là danh sách nơi máy được
//  phép gõ mật khẩu của khách và phát hành hóa đơn thuế. Tendoo ra v5 thì máy
//  phải TỪ CHỐI và nói rõ, chứ không được chạy trên giao diện chưa ai kiểm.
// ============================================================================

// Mới nhất đứng đầu — cũng là nơi máy mở khi chưa có tab nào.
const CAC_THE_HE = ['v4', 'v3'];
const NHOM = CAC_THE_HE.join('|');

const LA_TRANG_DANG_NHAP =
    new RegExp(`^https://id-(?:${NHOM})\\.tendoo\\.vn/(?:[^?#]*/)?signin(?:[/?#]|$)`, 'i');
const LA_TRANG_POS = new RegExp(`^https://seller-(?:${NHOM})\\.tendoo\\.vn/sales/pos`, 'i');

// Đã đăng nhập xong, đứng ở trang NÀO ĐÓ bên trong. Trừ /callback: đó là trạm
// trung chuyển của bước đăng nhập, phiên lúc ấy chưa dựng xong.
const LA_TRANG_DA_VAO =
    new RegExp(`^https://seller-(?:${NHOM})\\.tendoo\\.vn/(?!callback(?:[/?#]|$))`, 'i');

// Mẫu cho chrome.tabs.query.
const MAU_TAB_POS = CAC_THE_HE.map(v => `https://seller-${v}.tendoo.vn/sales/pos*`);
const MAU_TAB_BAN_HANG = CAC_THE_HE.map(v => `https://seller-${v}.tendoo.vn/*`);

const DANG_TEN_MIEN = /^https:\/\/((?:seller|id)-(v\d+)\.tendoo\.vn)(?:[/?#]|$)/i;
const biet = (theHe) => CAC_THE_HE.includes(theHe);

/** Thế hệ của một địa chỉ ('v4'). Không phải Tendoo, hoặc thế hệ CHƯA BIẾT → null. */
function theHeCua(url) {
    const m = DANG_TEN_MIEN.exec(String(url || ''));
    const v = m && m[2].toLowerCase();
    return biet(v) ? v : null;
}

/** Trang bán hàng của một thế hệ. Không rõ thế hệ → thế hệ mới nhất. */
const urlPos = (theHe) => `https://seller-${biet(theHe) ? theHe : CAC_THE_HE[0]}.tendoo.vn/sales/pos`;

/** Gốc API của một thế hệ. Không rõ → undefined, để bộ nối dùng mặc định của nó. */
const gocApi = (theHe) => (biet(theHe) ? `https://api${theHe}.tendoo.vn` : undefined);

/** Tab bị đưa sang một thế hệ CHƯA BIẾT thì trả câu nhắc; không phải thì ''. */
function nhacTheHeLa(url) {
    const m = DANG_TEN_MIEN.exec(String(url || ''));
    if (!m || theHeCua(url)) return '';
    return `Tendoo đã chuyển sang địa chỉ MỚI (${m[1]}) mà bản extension này chưa hỗ trợ — `
        + 'extension cần được cập nhật.';
}

const API = { CAC_THE_HE, LA_TRANG_DANG_NHAP, LA_TRANG_POS, LA_TRANG_DA_VAO,
              MAU_TAB_POS, MAU_TAB_BAN_HANG, theHeCua, urlPos, gocApi, nhacTheHeLa };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
if (typeof globalThis !== 'undefined') globalThis.HDT_DiaChiTendoo = API;

})();
