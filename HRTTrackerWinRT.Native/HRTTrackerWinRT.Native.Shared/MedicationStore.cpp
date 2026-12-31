#include "pch.h"
#include "MedicationStore.h"
#include "sqlite3.h"
#include <cmath>
#include <memory>
#include <mutex>
#include <set>
#include <string>

using namespace Platform;
using namespace Windows::Data::Json;
using namespace HRTTrackerWinRT_Native;

namespace
{
    std::mutex storeMutex;
    typedef std::unique_ptr<sqlite3, decltype(&sqlite3_close)> Database;
    typedef std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)> Statement;

    void Require(bool condition, const wchar_t* message)
    {
        if (!condition) { throw ref new InvalidArgumentException(ref new String(message)); }
    }

    void Check(sqlite3* db, int code)
    {
        if (code != SQLITE_OK)
        {
            auto message = db ? static_cast<const wchar_t*>(sqlite3_errmsg16(db)) : L"Cannot open SQLite database";
            throw ref new FailureException(ref new String(message));
        }
    }

    void Exec(sqlite3* db, const char* sql)
    {
        Check(db, sqlite3_exec(db, sql, nullptr, nullptr, nullptr));
    }

    Statement Prepare(sqlite3* db, const char* sql)
    {
        sqlite3_stmt* raw = nullptr;
        int code = sqlite3_prepare_v2(db, sql, -1, &raw, nullptr);
        Statement result(raw, sqlite3_finalize);
        Check(db, code);
        return result;
    }

    void Text(sqlite3* db, sqlite3_stmt* statement, int index, String^ value)
    {
        Check(db, sqlite3_bind_text16(statement, index, value->Data(), value->Length() * sizeof(wchar_t), SQLITE_TRANSIENT));
    }

    void Number(sqlite3* db, sqlite3_stmt* statement, int index, double value)
    {
        Check(db, sqlite3_bind_double(statement, index, value));
    }

    void Done(sqlite3* db, sqlite3_stmt* statement)
    {
        int code = sqlite3_step(statement);
        if (code != SQLITE_DONE) { Check(db, code == SQLITE_ROW ? SQLITE_ERROR : code); }
    }

    String^ ColumnText(sqlite3_stmt* statement, int column)
    {
        const wchar_t* value = static_cast<const wchar_t*>(sqlite3_column_text16(statement, column));
        Require(value != nullptr, L"Database contains a missing text value");
        return ref new String(value, sqlite3_column_bytes16(statement, column) / sizeof(wchar_t));
    }

    double Numeric(JsonObject^ object, String^ key)
    {
        double value = object->GetNamedNumber(key);
        Require(std::isfinite(value), L"Medication numbers must be finite");
        return value;
    }

    String^ Identifier(JsonObject^ object)
    {
        auto id = object->GetNamedString(L"id");
        Require(id->Length() > 0, L"Medication ID cannot be empty");
        return id;
    }

    bool In(String^ value, const wchar_t* const* choices, size_t count)
    {
        std::wstring text(value->Data(), value->Length());
        for (size_t i = 0; i < count; ++i) { if (text == choices[i]) { return true; } }
        return false;
    }

    void Validate(JsonObject^ item, bool plan)
    {
        Identifier(item);
        auto route = item->GetNamedString(L"route");
        auto ester = item->GetNamedString(L"ester");
        const wchar_t* routes[] = { L"INJECTION", L"ORAL", L"SUBLINGUAL", L"GEL", L"PATCH_APPLY", L"PATCH_REMOVE", L"ANTIANDROGEN" };
        const wchar_t* esters[] = { L"E2", L"EB", L"EV", L"EC", L"EN" };
        Require(In(route, routes, 7) && In(ester, esters, 5), L"Unsupported medication route or ester");
        Require(route == L"INJECTION" || ester == L"E2" || ((route == L"ORAL" || route == L"SUBLINGUAL") && ester == L"EV"), L"Ester is incompatible with route");
        double dose = Numeric(item, L"doseMG");
        auto extras = item->GetNamedObject(L"extras");
        for (auto pair : extras) { Numeric(extras, pair->Key); }
        Require(dose >= 0, L"Dose must not be negative");
        if (route == L"PATCH_APPLY" && extras->HasKey(L"RELEASE_RATE_UG_PER_DAY"))
        {
            Require(Numeric(extras, L"RELEASE_RATE_UG_PER_DAY") > 0, L"Patch rate must be positive");
        }
        else { Require(route == L"PATCH_REMOVE" || dose > 0, L"Dose must be positive"); }
        if (route == L"SUBLINGUAL" || route == L"ANTIANDROGEN")
        {
            double value = Numeric(extras, route == L"SUBLINGUAL" ? L"SUBLINGUAL_TIER" : L"ANTI_ANDROGEN_TYPE");
            Require(value >= 0 && value <= 3 && std::floor(value) == value, L"Invalid medication option");
        }
        if (!plan)
        {
            Require(std::abs(Numeric(item, L"timeH")) <= 2400000000.0, L"Record time is outside supported date range");
            return;
        }
        auto name = item->GetNamedString(L"name");
        const wchar_t* whitespace = L" \t\r\n\v\f\u00a0\u1680\u180e\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";
        Require(name->Length() > 0 && name->Length() <= 100 && std::wstring(name->Data(), name->Length()).find_first_not_of(whitespace) != std::wstring::npos, L"Plan name must contain 1 to 100 characters");
        auto schedule = item->GetNamedString(L"scheduleType");
        const wchar_t* schedules[] = { L"DAILY", L"WEEKLY", L"CUSTOM" };
        Require(In(schedule, schedules, 3), L"Invalid plan schedule");
        auto times = item->GetNamedArray(L"timeOfDay");
        Require(times->Size > 0, L"Plan needs at least one time");
        std::set<std::wstring> uniqueTimes;
        for (auto value : times)
        {
            auto timeValue = value->GetString();
            std::wstring time(timeValue->Data(), timeValue->Length());
            Require(time.size() == 5 && time[2] == L':' && time[0] >= L'0' && time[0] <= L'2' && time[1] >= L'0' && time[1] <= L'9' && time[3] >= L'0' && time[3] <= L'5' && time[4] >= L'0' && time[4] <= L'9' && time.substr(0, 2) <= L"23", L"Invalid daily time");
            Require(uniqueTimes.insert(time).second, L"Duplicate daily time");
        }
        auto days = item->GetNamedArray(L"daysOfWeek");
        std::set<int> uniqueDays;
        for (auto value : days)
        {
            double day = value->GetNumber();
            Require(day >= 1 && day <= 7 && std::floor(day) == day, L"Invalid weekday");
            Require(uniqueDays.insert(static_cast<int>(day)).second, L"Duplicate weekday");
        }
        Require(schedule != L"WEEKLY" || days->Size > 0, L"Weekly plan needs weekdays");
        double interval = Numeric(item, L"intervalDays");
        Require(interval > 0 && interval <= 2147483647 && std::floor(interval) == interval, L"Invalid day interval");
        item->GetNamedBoolean(L"isEnabled");
        double created = Numeric(item, L"createdAt");
        Require(std::abs(created) <= 8640000000000000.0 && std::floor(created) == created, L"Invalid creation timestamp");
    }

    Database Open(String^ path)
    {
        sqlite3* raw = nullptr;
        int code = sqlite3_open16(path->Data(), &raw);
        Database db(raw, sqlite3_close);
        Check(raw, code);
        Check(raw, sqlite3_busy_timeout(raw, 5000));
        // One transaction covers schema verification, the command and its returned snapshot.
        Exec(raw, "BEGIN IMMEDIATE");
        int version;
        {
            auto query = Prepare(raw, "PRAGMA user_version");
            int step = sqlite3_step(query.get());
            if (step != SQLITE_ROW) { Check(raw, step == SQLITE_DONE ? SQLITE_ERROR : step); }
            version = sqlite3_column_int(query.get(), 0);
        }
        Require(version == 0 || version == 1, L"Unsupported medication database version; database was not reset");
        if (version == 0)
        {
            Exec(raw,
                "CREATE TABLE dose_events (id TEXT NOT NULL PRIMARY KEY,route TEXT NOT NULL,timeH REAL NOT NULL,doseMG REAL NOT NULL CHECK(doseMG>=0),ester TEXT NOT NULL,extras TEXT NOT NULL);"
                "CREATE INDEX dose_events_time ON dose_events(timeH);"
                "CREATE TABLE medication_plans (id TEXT NOT NULL PRIMARY KEY,name TEXT NOT NULL,route TEXT NOT NULL,ester TEXT NOT NULL,doseMG REAL NOT NULL CHECK(doseMG>=0),scheduleType TEXT NOT NULL,timeOfDay TEXT NOT NULL,daysOfWeek TEXT NOT NULL,intervalDays INTEGER NOT NULL CHECK(intervalDays>0),isEnabled INTEGER NOT NULL CHECK(isEnabled IN (0,1)),extras TEXT NOT NULL,createdAt INTEGER NOT NULL);"
                "CREATE INDEX medication_plans_created ON medication_plans(createdAt);"
                "PRAGMA user_version=1;");
        }
        return db;
    }

    JsonArray^ ReadRows(sqlite3* db, sqlite3_stmt* query, bool plan)
    {
        auto rows = ref new JsonArray();
        int code;
        while ((code = sqlite3_step(query)) == SQLITE_ROW)
        {
            auto row = ref new JsonObject();
            row->Insert(L"id", JsonValue::CreateStringValue(ColumnText(query, 0)));
            row->Insert(L"route", JsonValue::CreateStringValue(ColumnText(query, 1)));
            row->Insert(L"ester", JsonValue::CreateStringValue(ColumnText(query, 2)));
            row->Insert(L"doseMG", JsonValue::CreateNumberValue(sqlite3_column_double(query, 3)));
            row->Insert(L"extras", JsonObject::Parse(ColumnText(query, 4)));
            if (plan)
            {
                row->Insert(L"name", JsonValue::CreateStringValue(ColumnText(query, 5)));
                row->Insert(L"scheduleType", JsonValue::CreateStringValue(ColumnText(query, 6)));
                row->Insert(L"timeOfDay", JsonArray::Parse(ColumnText(query, 7)));
                row->Insert(L"daysOfWeek", JsonArray::Parse(ColumnText(query, 8)));
                row->Insert(L"intervalDays", JsonValue::CreateNumberValue(sqlite3_column_double(query, 9)));
                row->Insert(L"isEnabled", JsonValue::CreateBooleanValue(sqlite3_column_int(query, 10) != 0));
                row->Insert(L"createdAt", JsonValue::CreateNumberValue(sqlite3_column_double(query, 11)));
            }
            else { row->Insert(L"timeH", JsonValue::CreateNumberValue(sqlite3_column_double(query, 5))); }
            Validate(row, plan);
            rows->Append(row);
        }
        if (code != SQLITE_DONE) { Check(db, code); }
        return rows;
    }

    const char* recordColumns = "SELECT id,route,ester,doseMG,extras,timeH FROM dose_events ";
    const char* planColumns = "SELECT id,route,ester,doseMG,extras,name,scheduleType,timeOfDay,daysOfWeek,intervalDays,isEnabled,createdAt FROM medication_plans ";

    JsonArray^ Query(sqlite3* db, bool plan, const char* suffix)
    {
        std::string sql = std::string(plan ? planColumns : recordColumns) + suffix;
        auto query = Prepare(db, sql.c_str());
        return ReadRows(db, query.get(), plan);
    }

    JsonObject^ Snapshot(sqlite3* db)
    {
        auto result = ref new JsonObject();
        result->Insert(L"version", JsonValue::CreateNumberValue(1));
        result->Insert(L"records", Query(db, false, "ORDER BY timeH DESC,id"));
        result->Insert(L"plans", Query(db, true, "ORDER BY createdAt DESC,id"));
        return result;
    }

    void Save(sqlite3* db, JsonObject^ item, bool plan)
    {
        Validate(item, plan);
        const char* recordSql = "INSERT INTO dose_events(id,route,ester,doseMG,extras,timeH) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET route=excluded.route,ester=excluded.ester,doseMG=excluded.doseMG,extras=excluded.extras,timeH=excluded.timeH";
        const char* planSql = "INSERT INTO medication_plans(id,route,ester,doseMG,extras,name,scheduleType,timeOfDay,daysOfWeek,intervalDays,isEnabled,createdAt) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET route=excluded.route,ester=excluded.ester,doseMG=excluded.doseMG,extras=excluded.extras,name=excluded.name,scheduleType=excluded.scheduleType,timeOfDay=excluded.timeOfDay,daysOfWeek=excluded.daysOfWeek,intervalDays=excluded.intervalDays,isEnabled=excluded.isEnabled,createdAt=excluded.createdAt";
        auto statement = Prepare(db, plan ? planSql : recordSql);
        Text(db, statement.get(), 1, Identifier(item));
        Text(db, statement.get(), 2, item->GetNamedString(L"route"));
        Text(db, statement.get(), 3, item->GetNamedString(L"ester"));
        Number(db, statement.get(), 4, Numeric(item, L"doseMG"));
        Text(db, statement.get(), 5, item->GetNamedObject(L"extras")->Stringify());
        if (plan)
        {
            Text(db, statement.get(), 6, item->GetNamedString(L"name"));
            Text(db, statement.get(), 7, item->GetNamedString(L"scheduleType"));
            Text(db, statement.get(), 8, item->GetNamedArray(L"timeOfDay")->Stringify());
            Text(db, statement.get(), 9, item->GetNamedArray(L"daysOfWeek")->Stringify());
            Number(db, statement.get(), 10, Numeric(item, L"intervalDays"));
            Number(db, statement.get(), 11, item->GetNamedBoolean(L"isEnabled") ? 1 : 0);
            Number(db, statement.get(), 12, Numeric(item, L"createdAt"));
        }
        else { Number(db, statement.get(), 6, Numeric(item, L"timeH")); }
        Done(db, statement.get());
    }

    IJsonValue^ Dispatch(sqlite3* db, JsonObject^ request)
    {
        auto operation = request->GetNamedString(L"operation");
        if (operation == L"load") { return Snapshot(db); }
        if (operation == L"saveRecord" || operation == L"savePlan")
        {
            Save(db, request->GetNamedObject(L"item"), operation == L"savePlan");
        }
        else if (operation == L"deleteRecord" || operation == L"deletePlan")
        {
            auto statement = Prepare(db, operation == L"deletePlan" ? "DELETE FROM medication_plans WHERE id=?" : "DELETE FROM dose_events WHERE id=?");
            Text(db, statement.get(), 1, Identifier(request));
            Done(db, statement.get());
        }
        else if (operation == L"deleteAllRecords" || operation == L"deleteAllPlans")
        {
            Exec(db, operation == L"deleteAllPlans" ? "DELETE FROM medication_plans" : "DELETE FROM dose_events");
        }
        else if (operation == L"setPlanEnabled")
        {
            auto statement = Prepare(db, "UPDATE medication_plans SET isEnabled=? WHERE id=?");
            Number(db, statement.get(), 1, request->GetNamedBoolean(L"enabled") ? 1 : 0);
            Text(db, statement.get(), 2, Identifier(request));
            Done(db, statement.get());
            Require(sqlite3_changes(db) == 1, L"Medication plan no longer exists");
        }
        else if (operation == L"getEnabledPlans") { return Query(db, true, "WHERE isEnabled=1 ORDER BY createdAt DESC,id"); }
        else if (operation == L"getPlanById")
        {
            std::string sql = std::string(planColumns) + "WHERE id=?";
            auto query = Prepare(db, sql.c_str());
            Text(db, query.get(), 1, Identifier(request));
            auto rows = ReadRows(db, query.get(), true);
            if (rows->Size) { return rows->GetAt(0); }
            return JsonValue::Parse(L"null");
        }
        else if (operation == L"getRecentEvents" || operation == L"getEventsByTimeRange" || operation == L"getEventsAfter")
        {
            std::string sql(recordColumns);
            if (operation == L"getRecentEvents") { sql += "ORDER BY timeH DESC,id LIMIT ?"; }
            else if (operation == L"getEventsAfter") { sql += "WHERE timeH>=? ORDER BY timeH ASC,id"; }
            else { sql += "WHERE timeH>=? AND timeH<=? ORDER BY timeH ASC,id"; }
            auto query = Prepare(db, sql.c_str());
            if (operation == L"getRecentEvents")
            {
                double limit = Numeric(request, L"limit");
                Require(limit >= 0 && limit <= 2147483647 && std::floor(limit) == limit, L"Invalid record limit");
                Number(db, query.get(), 1, limit);
            }
            else
            {
                double start = Numeric(request, L"startTimeH");
                Number(db, query.get(), 1, start);
                if (operation == L"getEventsByTimeRange")
                {
                    double end = Numeric(request, L"endTimeH");
                    Require(end >= start, L"Time range ends before its start");
                    Number(db, query.get(), 2, end);
                }
            }
            return ReadRows(db, query.get(), false);
        }
        else { throw ref new InvalidArgumentException(L"Unknown medication operation"); }
        return Snapshot(db);
    }
}

MedicationStore::MedicationStore() {}

Windows::Foundation::IAsyncOperation<String^>^ MedicationStore::ExecuteAsync(String^ request)
{
    auto path = Windows::Storage::ApplicationData::Current->LocalFolder->Path + L"\\hrt-tracker.db";
    return concurrency::create_async([path, request]() -> String^
    {
        auto result = ref new JsonObject();
        try
        {
            Require(request != nullptr, L"Missing medication request");
            auto command = JsonObject::Parse(request);
            std::lock_guard<std::mutex> lock(storeMutex);
            auto db = Open(path);
            result->Insert(L"data", Dispatch(db.get(), command));
            result->Insert(L"ok", JsonValue::CreateBooleanValue(true));
            // Materialize the response before commit, so validation/serialization failures roll back.
            auto json = result->Stringify();
            Exec(db.get(), "COMMIT");
            return json;
        }
        catch (Exception^ error)
        {
            result = ref new JsonObject();
            result->Insert(L"ok", JsonValue::CreateBooleanValue(false));
            result->Insert(L"error", JsonValue::CreateStringValue(error->Message));
            result->Insert(L"hresult", JsonValue::CreateNumberValue(error->HResult));
        }
        catch (const std::exception& error)
        {
            std::string message(error.what());
            std::wstring wide(message.begin(), message.end());
            result = ref new JsonObject();
            result->Insert(L"ok", JsonValue::CreateBooleanValue(false));
            result->Insert(L"error", JsonValue::CreateStringValue(ref new String(wide.c_str())));
        }
        return result->Stringify();
    });
}
