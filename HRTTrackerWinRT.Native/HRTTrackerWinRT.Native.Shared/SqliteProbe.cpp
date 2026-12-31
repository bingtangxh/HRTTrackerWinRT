#include "pch.h"
#include "SqliteProbe.h"
#include "sqlite3.h"
#include <memory>
#include <mutex>
#include <string>

#define HRT_WIDE_IMPL(value) L##value
#define HRT_WIDE(value) HRT_WIDE_IMPL(value)

using namespace HRTTrackerWinRT_Native;
using namespace Platform;
using namespace Windows::Data::Json;

namespace
{
    // Serialize probe runs, including calls from separate projected instances.
    std::mutex probeMutex;
    typedef std::unique_ptr<sqlite3, decltype(&sqlite3_close)> Database;
    typedef std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)> Statement;

    void Check(sqlite3* db, int code)
    {
        if (code != SQLITE_OK)
        {
            const wchar_t* detail = db ? static_cast<const wchar_t*>(sqlite3_errmsg16(db)) : L"SQLite initialization failed";
            throw ref new FailureException(ref new String(detail));
        }
    }

    Database Open(String^ path)
    {
        sqlite3* raw = nullptr;
        int code = sqlite3_open16(path->Data(), &raw);
        Database db(raw, sqlite3_close);
        Check(raw, code);
        Check(raw, sqlite3_busy_timeout(raw, 5000));
        return db;
    }

    void Execute(sqlite3* db, const char* sql)
    {
        Check(db, sqlite3_exec(db, sql, nullptr, nullptr, nullptr));
    }

    Statement Prepare(sqlite3* db, const char* sql)
    {
        sqlite3_stmt* raw = nullptr;
        int code = sqlite3_prepare_v2(db, sql, -1, &raw, nullptr);
        Statement statement(raw, sqlite3_finalize);
        Check(db, code);
        return statement;
    }

    void Step(sqlite3* db, sqlite3_stmt* statement, int expected)
    {
        int code = sqlite3_step(statement);
        if (code != expected)
        {
            Check(db, code == SQLITE_DONE || code == SQLITE_ROW ? SQLITE_ERROR : code);
        }
    }

    int ReadCount(sqlite3* db)
    {
        auto query = Prepare(db, "SELECT runs FROM probe_runs WHERE id=1");
        Step(db, query.get(), SQLITE_ROW);
        return sqlite3_column_int(query.get(), 0);
    }
}

SqliteProbe::SqliteProbe() {}

Windows::Foundation::IAsyncOperation<String^>^ SqliteProbe::RunAsync()
{
    // Resolve the app-owned path on the calling thread. SQLite work runs on a worker.
    auto path = Windows::Storage::ApplicationData::Current->LocalFolder->Path + L"\\sqlite-probe.db";
    return concurrency::create_async([path]() -> String^
    {
        String^ phase = L"open";
        try
        {
        std::lock_guard<std::mutex> lock(probeMutex);
        const wchar_t* sample = L"SQLite \u4e2d\u6587\u8bfb\u5199 ' \U0001F48A";
        auto db = Open(path);
        phase = L"create table";
        Execute(db.get(), "CREATE TABLE IF NOT EXISTS probe_runs (id INTEGER PRIMARY KEY CHECK(id=1), runs INTEGER NOT NULL, sample TEXT NOT NULL)");
        Execute(db.get(), "INSERT OR IGNORE INTO probe_runs VALUES(1,0,'')");
        int previous = ReadCount(db.get());
        phase = L"write transaction";
        Execute(db.get(), "BEGIN IMMEDIATE");
        {
            auto update = Prepare(db.get(), "UPDATE probe_runs SET runs=runs+1, sample=? WHERE id=1");
            Check(db.get(), sqlite3_bind_text16(update.get(), 1, sample, -1, SQLITE_TRANSIENT));
            Step(db.get(), update.get(), SQLITE_DONE);
        }
        Execute(db.get(), "COMMIT");
        phase = L"rollback";
        // A second transaction must leave the committed value intact after rollback.
        Execute(db.get(), "BEGIN IMMEDIATE; UPDATE probe_runs SET runs=runs+100 WHERE id=1; ROLLBACK");
        db.reset();
        phase = L"reopen";
        db = Open(path);
        int current = ReadCount(db.get());
        auto query = Prepare(db.get(), "SELECT sample FROM probe_runs WHERE id=1");
        Step(db.get(), query.get(), SQLITE_ROW);
        std::wstring actual(static_cast<const wchar_t*>(sqlite3_column_text16(query.get(), 0)));
        phase = L"verify persistence and Unicode";
        if (current != previous + 1 || actual != sample)
        {
            throw ref new FailureException(L"SQLite persistence, rollback or Unicode verification failed.");
        }
        auto integrity = Prepare(db.get(), "PRAGMA integrity_check");
        phase = L"integrity check";
        Step(db.get(), integrity.get(), SQLITE_ROW);
        auto integrityText = ref new String(static_cast<const wchar_t*>(sqlite3_column_text16(integrity.get(), 0)));
        if (integrityText != L"ok") { throw ref new FailureException(L"SQLite integrity check failed."); }
        auto result = ref new JsonObject();
        result->Insert(L"passed", JsonValue::CreateBooleanValue(true));
        result->Insert(L"version", JsonValue::CreateStringValue(ref new String(HRT_WIDE(SQLITE_VERSION))));
        result->Insert(L"databasePath", JsonValue::CreateStringValue(path));
        result->Insert(L"previousCount", JsonValue::CreateNumberValue(previous));
        result->Insert(L"currentCount", JsonValue::CreateNumberValue(current));
        result->Insert(L"sample", JsonValue::CreateStringValue(ref new String(actual.c_str())));
        result->Insert(L"integrity", JsonValue::CreateStringValue(integrityText));
        return result->Stringify();
        }
        catch (Exception^ error)
        {
            auto result = ref new JsonObject();
            result->Insert(L"passed", JsonValue::CreateBooleanValue(false));
            result->Insert(L"phase", JsonValue::CreateStringValue(phase));
            result->Insert(L"error", JsonValue::CreateStringValue(error->Message));
            result->Insert(L"hresult", JsonValue::CreateNumberValue(error->HResult));
            return result->Stringify();
        }
        catch (const std::exception& error)
        {
            std::string message(error.what());
            std::wstring wide(message.begin(), message.end());
            auto result = ref new JsonObject();
            result->Insert(L"passed", JsonValue::CreateBooleanValue(false));
            result->Insert(L"phase", JsonValue::CreateStringValue(phase));
            result->Insert(L"error", JsonValue::CreateStringValue(ref new String(wide.c_str())));
            return result->Stringify();
        }
    });
}

