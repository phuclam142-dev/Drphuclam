/* DichSachPDF.exe — trình khởi chạy: chạy runtime\node.exe với app\server.mjs, không cần cài đặt gì. */
#include <windows.h>
#include <stdio.h>
#include <wchar.h>

int wmain(void) {
  SetConsoleOutputCP(CP_UTF8);
  SetConsoleTitleW(L"Dich Sach PDF Y Khoa");
  wchar_t dir[MAX_PATH];
  DWORD n = GetModuleFileNameW(NULL, dir, MAX_PATH);
  if (n == 0 || n >= MAX_PATH) return 1;
  wchar_t *slash = wcsrchr(dir, L'\\');
  if (slash) *slash = 0;

  wchar_t node[MAX_PATH * 2], app[MAX_PATH * 2], cmd[MAX_PATH * 4];
  swprintf(node, MAX_PATH * 2, L"%ls\\runtime\\node.exe", dir);
  swprintf(app, MAX_PATH * 2, L"%ls\\app", dir);
  if (GetFileAttributesW(node) == INVALID_FILE_ATTRIBUTES || GetFileAttributesW(app) == INVALID_FILE_ATTRIBUTES) {
    wprintf(L"Khong tim thay thu muc 'runtime' hoac 'app' canh file nay.\n");
    wprintf(L"Hay giai nen TOAN BO file zip roi chay lai (khong chay truc tiep trong file zip).\n\nNhan Enter de dong...");
    getchar();
    return 1;
  }
  SetEnvironmentVariableW(L"NODE_ENV", L"production");
  SetEnvironmentVariableW(L"DICHSACH_HOST", L"127.0.0.1");
  SetEnvironmentVariableW(L"DICHSACH_PORT", L"3311");
  SetEnvironmentVariableW(L"DICHSACH_DESKTOP", L"1");
  swprintf(cmd, MAX_PATH * 4, L"\"%ls\" --disable-warning=ExperimentalWarning server.mjs", node);

  wprintf(L"Dang khoi dong Dich Sach PDF... (lan dau co the mat 10-20 giay)\n");
  STARTUPINFOW si = { sizeof(si) };
  PROCESS_INFORMATION pi;
  if (!CreateProcessW(NULL, cmd, NULL, NULL, FALSE, 0, NULL, app, &si, &pi)) {
    wprintf(L"Khong chay duoc chuong trinh (ma loi %lu). Phan mem diet virus co the da chan file.\n\nNhan Enter de dong...", GetLastError());
    getchar();
    return 1;
  }
  WaitForSingleObject(pi.hProcess, INFINITE);
  DWORD code = 0;
  GetExitCodeProcess(pi.hProcess, &code);
  CloseHandle(pi.hThread);
  CloseHandle(pi.hProcess);
  if (code != 0) {
    wprintf(L"\nChuong trinh dung do loi (ma %lu). Chup man hinh cua so nay gui BS Lam de duoc ho tro.\n\nNhan Enter de dong...", code);
    getchar();
  }
  return (int)code;
}
