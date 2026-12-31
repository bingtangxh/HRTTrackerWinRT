# SQLite amalgamation

Version: **3.51.1**. Official source archive:
https://www.sqlite.org/2025/sqlite-amalgamation-3510100.zip

Downloaded archive SHA-256:
`84a85d6a1b920234349f01720912c12391a4f0cb5cb998087e641dee3ef8ef2e`.

The vendored files are `sqlite3.c` and `sqlite3.h`. SQLite is public domain;
the upstream notices remain in both files. `shell.c` is not needed by this app.

SQLite 3.55.0 was also inspected during integration. It no longer contains the
`SQLITE_OS_WINRT` implementation used by these Windows Store/Phone 8.1 projects.
3.51.1 is pinned for this compatibility experiment; this is not a claim that it
is the newest usable release or a completed production dependency review.

The shared native project compiles `sqlite3.c` as C, without C++/CX or a
precompiled header, and links the resulting object into each Native DLL.
No separate SQLite DLL, service, executable or installation is required.

Compile definitions:

- `SQLITE_OS_WINRT=1`: use the restricted Windows runtime file APIs.
- `SQLITE_THREADSAFE=1`: keep SQLite's serialized threading support.
- `SQLITE_TEMP_STORE=3`: keep temporary databases/tables in memory.
- `SQLITE_OMIT_LOAD_EXTENSION`: omit dynamic extension loading.
- `SQLITE_OMIT_WAL`, `SQLITE_MAX_MMAP_SIZE=0`: avoid mapped file APIs unavailable
  in the Phone 8.1 SDK. Normal on-disk rollback journaling remains enabled.

Two small local changes in `sqlite3.c` exclude unused desktop API entries from
the WinRT system-call table:

1. Set the `WaitForSingleObject` entry to null under `SQLITE_OS_WINRT`.
   The WinRT sleep implementation uses `WaitForSingleObjectEx`; the desktop
   locking-timeout feature (`SQLITE_ENABLE_SETLK_TIMEOUT`) is not enabled.
2. Exclude `GetModuleHandleW` under `SQLITE_OS_WINRT`. That table entry is not
   used by the WinRT implementation.

Both APIs are hidden by the 8.1 AppContainer SDK headers. Keep these changes
visible when replacing the amalgamation with another upstream version.
