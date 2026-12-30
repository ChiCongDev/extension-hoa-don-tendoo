'use strict';

// ⚠️ TOÀN BỘ FILE NẰM TRONG MỘT PHẠM VI RIÊNG (hàm bọc ngoài).

(function () {

// ============================================================================
//  GỌI TENDOO QUA TAB — đường đi của phần ĐỌC DOANH THU (30/12/2026)
//
//  Cổng API Tendoo trả 403 (thân rỗng) cho mọi lời gọi mang nguồn
//  chrome-extension://, tức mọi lời gọi phát ra từ tiến trình nền. Cùng lời gọi ấy
//  đi ra từ một trang seller-v4 thì qua. Nên phần đọc doanh thu nhờ kịch bản trên
//  trang (tendoo/goiHo.js) gọi hộ. Xuất hóa đơn vốn đã chạy trong trang, không đổi.
//
//  Có sẵn tab seller-v4 thì mượn, không có thì mở một tab PHỤ đứng yên ở
//  favicon.ico, đọc xong đóng. Trang đó không chạy mã Tendoo và không phải trang
//  bán hàng, nên lượt xuất hóa đơn không bao giờ nhặt nhầm nó.
// ============================================================================

const DiaChi = (typeof module !== 'undefined' && module.exports)
    ? require('./diaChiTendoo') : globalThis.HDT_DiaChiTendoo;
const NhipDo = (typeof module !== 'undefined' && module.exports)
    ? require('./nhipDo') : globalThis.HDT_NhipDo;

const LOAI_HOI = 'hdt-goi-ho-hoi';
const LOAI_GOI = 'hdt-goi-ho';
// Thế hệ mới nhất — cũng là thế hệ máy đăng nhập (chung/dangNhapApi.js).
const URL_TAB_PHU = `https://seller-${DiaChi.CAC_THE_HE[0]}.tendoo.vn/favicon.ico`;
const MAU_TAB_MUON = `https://seller-${DiaChi.CAC_THE_HE[0]}.tendoo.vn/*`;
const LOI_KHONG_CO_TRANG = 'Không mở được trang Tendoo để đọc doanh thu — sẽ thử lại ở lượt sau.';

const loiHuy = () => Object.assign(new Error('Aborted'), { name: 'AbortError' });

/**
 * Một PHIÊN gọi qua tab, dùng cho một lượt quét: mở tối đa một lần, xong thì
 * `dong()` để dọn tab mình đã mở.
 *
 * @param {object} p
 * @param {object} p.chromeApi   { tabs: {query,create,get,remove,sendMessage} }
 * @param {object} [p.nhip]      ghi đè con số trong chung/nhipDo.js (cho bài kiểm)
 */
function moPhien({ chromeApi, nhip }) {
    const N = { ...NhipDo, ...(nhip || {}) };
    const nghi = (ms) => new Promise(r => setTimeout(r, ms));
    let tabId = null;
    let khongMoDuoc = false;      // mở hỏng một lần thì cả lượt không mở thêm
    let dangTim = null;
    const cuaMinh = new Set();    // tab mình mở, hoặc tab phụ sót lại -> đóng khi xong
    const tranh = new Set();      // tab đã dùng mà hỏng giữa chừng

    /** Đợi một lời hứa tối đa chừng này; quá hạn hoặc hỏng -> null. */
    function trongHan(hua, ms) {
        return new Promise((xong) => {
            const hen = setTimeout(() => xong(null), ms);
            Promise.resolve(hua).then(
                (v) => { clearTimeout(hen); xong(v); },
                () => { clearTimeout(hen); xong(null); });
        });
    }

    async function traLoiDuoc(id) {
        const r = await trongHan(chromeApi.tabs.sendMessage(id, { loai: LOAI_HOI }), N.HAN_HOI_TAB);
        return !!(r && r.sanSang);
    }

    /** Mượn một tab seller-v4 đang mở. Tab ngủ hay câm thì bỏ qua, KHÔNG đánh thức. */
    async function muonTab() {
        const cac = await Promise.resolve(chromeApi.tabs.query({ url: MAU_TAB_MUON }))
            .catch(() => []);
        const dung = (cac || [])
            .filter(t => !t.discarded && !t.frozen && t.status !== 'unloaded' && !tranh.has(t.id))
            // Tab phụ sót lại (máy tắt giữa lượt trước) dùng trước, để được dọn.
            .sort((a, b) => Number(b.url === URL_TAB_PHU) - Number(a.url === URL_TAB_PHU));
        for (const t of dung) {
            if (await traLoiDuoc(t.id)) {
                if (t.url === URL_TAB_PHU) cuaMinh.add(t.id);
                return t.id;
            }
        }
        return null;
    }

    /** Mở tab phụ và đợi nó trả lời được. */
    async function moTabPhu() {
        let tab = null;
        try { tab = await chromeApi.tabs.create({ url: URL_TAB_PHU, active: false }); }
        catch (e) { return null; }
        if (!tab || tab.id == null) return null;
        cuaMinh.add(tab.id);

        const het = Date.now() + N.HAN_CHO_TAB_PHU;
        let taiXongLuc = null;
        while (Date.now() < het) {
            if (await traLoiDuoc(tab.id)) return tab.id;
            let t = null;
            try { t = await chromeApi.tabs.get(tab.id); } catch (e) { return null; }   // bị đóng
            // Tải xong mà vẫn câm (mất mạng, trang lỗi của Chrome) thì thôi sớm.
            if (t && t.status === 'complete') {
                taiXongLuc = taiXongLuc || Date.now();
                if (Date.now() - taiXongLuc > N.HAN_SAU_KHI_TAI) return null;
            } else {
                taiXongLuc = null;
            }
            await nghi(N.NHIN_TAB);
        }
        return null;
    }

    /** Có tab để gọi chưa; chưa thì mượn hoặc mở. */
    async function sanSang() {
        if (tabId != null) return true;
        if (khongMoDuoc) return false;
        if (!dangTim) {
            dangTim = (async () => {
                const muon = await muonTab();
                return muon != null ? muon : moTabPhu();
            })().then((id) => {
                tabId = id;
                if (id == null) khongMoDuoc = true;
                return id != null;
            }).finally(() => { dangTim = null; });
        }
        return dangTim;
    }

    function boTab(id) {
        tranh.add(id);
        if (tabId === id) tabId = null;
    }

    /** Gửi cho tab. Tab mất, đổi trang giữa chừng, không trả lời tử tế -> null. */
    function gui(id, tin, signal) {
        return new Promise((xong, hong) => {
            if (signal && signal.aborted) { hong(loiHuy()); return; }
            const khiHuy = () => hong(loiHuy());
            if (signal) signal.addEventListener('abort', khiHuy, { once: true });
            const don = () => { if (signal) signal.removeEventListener('abort', khiHuy); };
            Promise.resolve(chromeApi.tabs.sendMessage(id, tin)).then(
                (r) => { don(); xong(r && typeof r === 'object' ? r : null); },
                () => { don(); xong(null); });
        });
    }

    /**
     * Thay cho `fetch` của tiến trình nền (chỉ POST, đúng những đường goiHo cho phép).
     * Trả { ok, status, json() }; mất mạng -> TypeError, quá hạn -> AbortError.
     */
    async function goiMang(url, tuyChon = {}) {
        // Hai lần: tab đang dùng có thể bị đóng hay chuyển trang đúng lúc gọi.
        for (let lan = 0; lan < 2; lan++) {
            if (!(await sanSang())) break;
            const id = tabId;
            let r;
            try {
                r = await gui(id, { loai: LOAI_GOI, url: String(url), headers: tuyChon.headers || {},
                                    body: tuyChon.body, hanMs: N.HAN_GOI_HO }, tuyChon.signal);
            } catch (e) {
                // Quá hạn của bên gọi: tab câm hẳn (đông cứng) thì lời sau dùng tab khác.
                if (!(await traLoiDuoc(id))) boTab(id);
                throw e;
            }
            if (!r) { boTab(id); continue; }
            if (r.loi === 'QUA_HAN') throw loiHuy();
            if (r.loi) throw new TypeError('Failed to fetch');
            return { ok: r.status >= 200 && r.status < 300, status: r.status,
                     json: async () => JSON.parse(r.than) };
        }
        throw new TypeError('Failed to fetch');
    }

    /** Đóng tab mình mở. Người dùng đã mở nó ra và đi trang khác thì để yên. */
    async function dong() {
        for (const id of cuaMinh) {
            try {
                const t = await chromeApi.tabs.get(id);
                if (t && t.active && t.url && t.url !== URL_TAB_PHU) continue;
                await chromeApi.tabs.remove(id);
            } catch (e) { /* đã đóng rồi */ }
        }
        cuaMinh.clear();
        tabId = null;
    }

    return { sanSang, goiMang, dong };
}

const API = { moPhien, URL_TAB_PHU, MAU_TAB_MUON, LOAI_HOI, LOAI_GOI, LOI_KHONG_CO_TRANG };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
if (typeof globalThis !== 'undefined') globalThis.HDT_GoiQuaTab = API;

})();
