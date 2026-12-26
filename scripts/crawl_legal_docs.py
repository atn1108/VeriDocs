#!/usr/bin/env python3
"""
Crawl official legal documents related to VeriDocs project.
Primary source for TVPL metadata/links: thuvienphapluat.vn (checked via probe; blocked by Cloudflare for plain HTTP).
Primary automated download source: vanban.chinhphu.vn (Vietnam Government Legal Portal - signed official PDFs + metadata).

Outputs into ./legal_docs/:
  - index.json          : Metadata, URLs & crawl status for every document
  - search_html/<slug>.html : Raw search response HTML for auditability
  - pdfs/<slug>.pdf     : Official signed PDF from datafiles.chinhphu.vn
  - texts/<slug>.txt    : Extracted clean text from official PDF (if pypdf/pdftotext available) or result metadata
"""

from __future__ import annotations

import html as html_lib
import http.cookiejar
import json
import re
import shutil
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Dict, List, Optional, Tuple

BASE_DIR = Path(__file__).resolve().parent.parent
OUT_DIR = BASE_DIR / "legal_docs"
RAW_DIR = OUT_DIR / "search_html"
TEXT_DIR = OUT_DIR / "texts"
PDF_DIR = OUT_DIR / "pdfs"

SEARCH_PAGE_URL = "https://vanban.chinhphu.vn/he-thong-van-ban"

UA_HEADERS = [
    (
        "User-Agent",
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    ),
    ("Accept-Language", "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7"),
    ("Referer", SEARCH_PAGE_URL),
]

TARGET_DOCUMENTS: List[Dict[str, str]] = [
    {
        "slug": "nd_118_2025_co_che_mot_cua",
        "code": "118/2025/NĐ-CP",
        "topic": "Cơ chế một cửa, một cửa liên thông giải quyết TTHC",
        "role": "Khung vận hành Trung tâm Phục vụ HCC, Bộ phận Một cửa, Cổng DVCQG (hiệu lực 01/07/2025)",
    },
    {
        "slug": "nd_367_2025_sua_doi_118",
        "code": "367/2025/NĐ-CP",
        "topic": "Sửa đổi, bổ sung Nghị định 118/2025/NĐ-CP",
        "role": "Cập nhật quy định cơ chế một cửa, một cửa liên thông cuối 2025",
    },
    {
        "slug": "nd_309_2026_sua_doi_118",
        "code": "309/2026/NĐ-CP",
        "topic": "Sửa đổi, bổ sung Nghị định 118/2025/NĐ-CP",
        "role": "Cập nhật quy định cơ chế một cửa, một cửa liên thông năm 2026",
    },
    {
        "slug": "nd_45_2020_tthc_dien_tu",
        "code": "45/2020/NĐ-CP",
        "topic": "Thực hiện thủ tục hành chính trên môi trường điện tử",
        "role": "Nguyên tắc số hóa, giá trị pháp lý hồ sơ điện tử, không yêu cầu nộp lại dữ liệu đã có",
    },
    {
        "slug": "luat_91_2025_bao_ve_dlcn",
        "code": "91/2025/QH15",
        "topic": "Luật Bảo vệ dữ liệu cá nhân",
        "role": "Bảo vệ dữ liệu cá nhân, consent, dữ liệu nhạy cảm, xử lý bằng AI (hiệu lực 01/01/2026)",
    },
    {
        "slug": "nd_13_2023_bao_ve_dlcn",
        "code": "13/2023/NĐ-CP",
        "topic": "Nghị định Bảo vệ dữ liệu cá nhân (tiền nhiệm/tham chiếu)",
        "role": "Khung tiền nhiệm của Luật 91/2025/QH15, đối chiếu các yêu cầu kỹ thuật",
    },
    {
        "slug": "luat_20_2023_giao_dich_dien_tu",
        "code": "20/2023/QH15",
        "topic": "Luật Giao dịch điện tử",
        "role": "Thông điệp dữ liệu, chữ ký điện tử, dịch vụ tin cậy",
    },
    {
        "slug": "luat_26_2023_can_cuoc",
        "code": "26/2023/QH15",
        "topic": "Luật Căn cước",
        "role": "Thẻ căn cước, căn cước điện tử, chuẩn hóa trường thông tin định danh",
    },
    {
        "slug": "nd_69_2024_dinh_danh_dien_tu",
        "code": "69/2024/NĐ-CP",
        "topic": "Định danh và xác thực điện tử (VNeID)",
        "role": "Tài khoản định danh điện tử, tích hợp eKYC/VNeID",
    },
    {
        "slug": "nd_23_2015_chung_thuc",
        "code": "23/2015/NĐ-CP",
        "topic": "Cấp bản sao từ sổ gốc, chứng thực bản sao từ bản chính",
        "role": "Rule nghiệp vụ cho thủ tục sao y/chứng thực (TTHC-01)",
    },
    {
        "slug": "luat_60_2014_ho_tich",
        "code": "60/2014/QH13",
        "topic": "Luật Hộ tịch",
        "role": "Rule nghiệp vụ đăng ký khai sinh, kết hôn, trích lục (TTHC-02, TTHC-03)",
    },
    {
        "slug": "luat_68_2020_cu_tru",
        "code": "68/2020/QH14",
        "topic": "Luật Cư trú",
        "role": "Rule nghiệp vụ thường trú, tạm trú, xác nhận cư trú (TTHC-04, TTHC-05)",
    },
    {
        "slug": "tt_01_2020_btp_chung_thuc",
        "code": "01/2020/TT-BTP",
        "topic": "Hướng dẫn chi tiết Nghị định 23/2015/NĐ-CP về chứng thực",
        "role": "Chi tiết nghiệp vụ chứng thực bản sao, chứng thực chữ ký, lời chứng (TTHC-01, TTHC-07)",
    },
    {
        "slug": "tt_04_2020_btp_ho_tich",
        "code": "04/2020/TT-BTP",
        "topic": "Hướng dẫn thi hành Luật Hộ tịch và Nghị định 123/2015/NĐ-CP",
        "role": "Chi tiết ủy quyền đăng ký hộ tịch, khai sinh, kết hôn, giấy độc thân (TTHC-02, TTHC-03, TTHC-08)",
    },
    {
        "slug": "nd_104_2022_bo_so_ho_khau",
        "code": "104/2022/NĐ-CP",
        "topic": "Sửa đổi quy định liên quan bỏ sổ hộ khẩu giấy, sổ tạm trú giấy",
        "role": "Thay thế sổ hộ khẩu giấy bằng dữ liệu dân cư/VNeID/CT07 (TTHC-04, TTHC-05)",
    },
    {
        "slug": "tt_66_2023_bca_cu_tru",
        "code": "66/2023/TT-BCA",
        "topic": "Hướng dẫn biểu mẫu đăng ký cư trú (CT01, CT07...)",
        "role": "Chi tiết biểu mẫu CT01, CT07, đăng ký thường trú/tạm trú (TTHC-04, TTHC-05)",
    },
    {
        "slug": "luat_52_2014_hon_nhan_gia_dinh",
        "code": "52/2014/QH13",
        "topic": "Luật Hôn nhân và gia đình",
        "role": "Điều kiện kết hôn, ly hôn, tình trạng hôn nhân (TTHC-03, TTHC-08)",
    },
    {
        "slug": "luat_31_2024_dat_dai",
        "code": "31/2024/QH15",
        "topic": "Luật Đất đai 2024",
        "role": "Chứng minh quyền sử dụng đất/chỗ ở hợp pháp, thủ tục sổ đỏ thường gặp",
    },
    {
        "slug": "luat_36_2024_atgt_duong_bo",
        "code": "36/2024/QH15",
        "topic": "Luật Trật tự, an toàn giao thông đường bộ",
        "role": "Giấy phép lái xe, đăng ký xe và giấy tờ giao thông thường ngày",
    },
    {
        "slug": "luat_41_2024_bhxh",
        "code": "41/2024/QH15",
        "topic": "Luật Bảo hiểm xã hội 2024",
        "role": "Thủ tục bảo hiểm xã hội, sổ BHXH, hưởng chế độ thường gặp",
    },
]


def norm_code(s: str) -> str:
    return re.sub(r"\s+", "", s).lower().replace("đ", "d")


def clean_text(raw_html: str) -> str:
    t = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", raw_html)
    t = re.sub(r"<[^>]+>", " ", t)
    t = html_lib.unescape(t)
    return re.sub(r"\s+", " ", t).strip()


def make_opener() -> urllib.request.OpenerDirector:
    cj = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    opener.addheaders = UA_HEADERS
    return opener


def probe_tvpl() -> Dict[str, object]:
    url = "https://thuvienphapluat.vn/page/tim-van-ban.aspx?keyword=118/2025/N%C4%90-CP"
    req = urllib.request.Request(url, headers=dict(UA_HEADERS))
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            body = r.read().decode("utf-8", errors="replace")
            return {"accessible": True, "status": r.status, "length": len(body)}
    except Exception as exc:
        return {"accessible": False, "url": url, "error": f"{type(exc).__name__}: {exc}"}


def aspnet_search(opener: urllib.request.OpenerDirector, form_page: str, keyword: str) -> str:
    def hidden(name: str) -> str:
        m = re.search(rf'name="{re.escape(name)}"[^>]*value="([^"]*)"', form_page, re.I)
        return html_lib.unescape(m.group(1)) if m else ""

    payload = {
        "__VIEWSTATE": hidden("__VIEWSTATE"),
        "__VIEWSTATEGENERATOR": hidden("__VIEWSTATEGENERATOR"),
        "__EVENTVALIDATION": hidden("__EVENTVALIDATION"),
        "ctrl_191017_163$txtSearchKeyword": keyword,
        "ctrl_191017_163$btnSearch": "Tìm kiếm",
        "ctrl_191017_163$hidIsSearch": "1",
    }
    encoded = urllib.parse.urlencode(payload).encode("utf-8")
    return opener.open(SEARCH_PAGE_URL, data=encoded, timeout=30).read().decode("utf-8", errors="replace")


def parse_result_rows(res_html: str) -> List[Dict[str, object]]:
    """Parse table rows in vanban.chinhphu.vn search results."""
    rows: List[Dict[str, object]] = []
    for tr in re.findall(r"(?is)<tr[^>]*>(.*?)</tr>", res_html):
        if "datafiles.chinhphu.vn" not in tr and "docid=" not in tr:
            continue
        tds = re.findall(r"(?is)<td[^>]*>(.*?)</td>", tr)
        if len(tds) < 3:
            continue
        code_text = clean_text(tds[0])
        date_text = clean_text(tds[1])
        summary_text = clean_text(tds[2])
        pdf_urls = [html_lib.unescape(u) for u in re.findall(r'href="([^"]+\.pdf(?:\?[^"]*)?)"', tr, re.I)]
        pdf_urls = [
            ("https://vanban.chinhphu.vn" + u if u.startswith("/") else u)
            for u in dict.fromkeys(pdf_urls)
        ]
        detail_match = re.search(r'href="([^"]*docid=\d+[^"]*)"', tr, re.I)
        detail_url = None
        if detail_match:
            du = html_lib.unescape(detail_match.group(1))
            detail_url = ("https://vanban.chinhphu.vn" + du) if du.startswith("/") else du
        rows.append(
            {
                "so_ky_hieu": code_text,
                "ngay_ban_hanh": date_text,
                "trich_yeu": summary_text,
                "detail_url": detail_url,
                "pdf_urls": pdf_urls,
            }
        )
    return rows


def pick_best_row(rows: List[Dict[str, object]], target_code: str) -> Optional[Dict[str, object]]:
    tc = norm_code(target_code)
    exact_pat = re.compile(rf"(?<!\d){re.escape(tc)}(?!\w)")
    # Exact boundary match on số ký hiệu (avoid matching 145/2020 when searching 45/2020)
    for r in rows:
        skh = norm_code(str(r.get("so_ky_hieu", "")))
        if skh == tc or skh.startswith(tc):
            return r
    for r in rows:
        skh = norm_code(str(r.get("so_ky_hieu", "")))
        if exact_pat.search(skh):
            return r
    # Fallback: boundary match inside trích yếu
    for r in rows:
        ty = norm_code(str(r.get("trich_yeu", "")))
        if exact_pat.search(ty):
            return r
    return None


def download_binary(url: str, dest: Path) -> Tuple[bool, int]:
    req = urllib.request.Request(url, headers=dict(UA_HEADERS))
    with urllib.request.urlopen(req, timeout=45) as resp:
        data = resp.read()
    if data.startswith(b"%PDF") or len(data) > 1024:
        dest.write_bytes(data)
        return True, len(data)
    return False, len(data)


def extract_pdf_text_if_possible(pdf_path: Path, txt_path: Path) -> Optional[int]:
    """Try pdftotext, pypdf, or fitz (PyMuPDF) if installed; return char count or None."""
    if shutil.which("pdftotext"):
        proc = subprocess.run(
            ["pdftotext", "-enc", "UTF-8", str(pdf_path), str(txt_path)],
            capture_output=True,
            text=True,
            timeout=30,
        )
        if proc.returncode == 0 and txt_path.exists():
            return len(txt_path.read_text(encoding="utf-8", errors="replace"))
    for mod in ("pypdf", "PyPDF2"):
        try:
            m = __import__(mod)
            reader = m.PdfReader(str(pdf_path))
            chunks = [(p.extract_text() or "") for p in reader.pages]
            content = "\n\n".join(chunks).strip()
            if content:
                txt_path.write_text(content, encoding="utf-8")
                return len(content)
        except Exception:
            pass
    try:
        import fitz  # type: ignore
        doc = fitz.open(str(pdf_path))
        content = "\n\n".join(page.get_text() for page in doc).strip()
        if content:
            txt_path.write_text(content, encoding="utf-8")
            return len(content)
    except Exception:
        pass
    return None


def main() -> int:
    for d in (OUT_DIR, RAW_DIR, TEXT_DIR, PDF_DIR):
        d.mkdir(parents=True, exist_ok=True)

    print("[*] Probing thuvienphapluat.vn ...")
    tvpl_probe = probe_tvpl()
    print(f"    TVPL accessible: {tvpl_probe.get('accessible')} | {tvpl_probe}")

    print("[*] Loading vanban.chinhphu.vn search form ...")
    opener = make_opener()
    form_page = opener.open(SEARCH_PAGE_URL, timeout=25).read().decode("utf-8", errors="replace")

    results: List[Dict[str, object]] = []
    for doc in TARGET_DOCUMENTS:
        slug = doc["slug"]
        code = doc["code"]
        print(f"\n[*] Searching {code} — {doc['topic']}")
        entry: Dict[str, object] = {
            "slug": slug,
            "code": code,
            "topic": doc["topic"],
            "role_in_veridocs": doc["role"],
            "tvpl_search_url": "https://thuvienphapluat.vn/page/tim-van-ban.aspx?keyword=" + urllib.parse.quote(code),
            "source_used": "vanban.chinhphu.vn",
            "status": "pending",
            "pdf_files": [],
            "text_file": None,
        }
        try:
            res_html = aspnet_search(opener, form_page, code)
            (RAW_DIR / f"{slug}.html").write_text(res_html, encoding="utf-8")
            rows = parse_result_rows(res_html)
            best = pick_best_row(rows, code)
            if not best:
                entry["status"] = "not_found"
                entry["rows_returned"] = len(rows)
                print(f"  [!] No exact match for {code} (rows={len(rows)})")
                results.append(entry)
                time.sleep(0.5)
                continue

            entry["metadata"] = {
                "so_ky_hieu": best["so_ky_hieu"],
                "ngay_ban_hanh": best["ngay_ban_hanh"],
                "trich_yeu": best["trich_yeu"],
            }
            entry["detail_url"] = best.get("detail_url")
            pdf_urls: List[str] = list(best.get("pdf_urls", []))  # type: ignore[arg-type]
            entry["pdf_urls"] = pdf_urls

            saved_pdfs: List[str] = []
            for idx, purl in enumerate(pdf_urls[:2], start=1):
                fname = f"{slug}_{idx}.pdf" if len(pdf_urls) > 1 else f"{slug}.pdf"
                dest = PDF_DIR / fname
                try:
                    ok, nbytes = download_binary(purl, dest)
                    if ok:
                        rel = str(dest.relative_to(BASE_DIR)).replace("\\", "/")
                        saved_pdfs.append(rel)
                        print(f"  [+] PDF saved: {fname} ({nbytes:,} bytes)")
                        if idx == 1:
                            txt_path = TEXT_DIR / f"{slug}.txt"
                            chars = extract_pdf_text_if_possible(dest, txt_path)
                            if chars:
                                entry["text_file"] = str(txt_path.relative_to(BASE_DIR)).replace("\\", "/")
                                entry["text_chars"] = chars
                                print(f"  [+] Text extracted: {chars:,} chars")
                except Exception as pexc:
                    print(f"  [!] PDF download failed ({purl}): {pexc}")

            entry["pdf_files"] = saved_pdfs
            entry["status"] = "downloaded" if saved_pdfs else "metadata_only"
            print(f"  [+] {best['so_ky_hieu']} ({best['ngay_ban_hanh']}): {str(best['trich_yeu'])[:110]}")
            # Refresh form_page tokens softly for next query if ViewState changed
            if "__VIEWSTATE" in res_html:
                form_page = res_html
        except Exception as exc:
            entry["status"] = "error"
            entry["error"] = f"{type(exc).__name__}: {exc}"
            print(f"  [!] Error for {code}: {exc}")

        results.append(entry)
        time.sleep(0.5)

    index_path = OUT_DIR / "index.json"
    payload = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S+07:00"),
        "tvpl_probe": tvpl_probe,
        "total": len(results),
        "downloaded_with_pdf": sum(1 for r in results if r["status"] == "downloaded"),
        "metadata_only": sum(1 for r in results if r["status"] == "metadata_only"),
        "documents": results,
    }
    index_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\n[DONE] PDF downloaded: {payload['downloaded_with_pdf']}/{payload['total']} -> {index_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
