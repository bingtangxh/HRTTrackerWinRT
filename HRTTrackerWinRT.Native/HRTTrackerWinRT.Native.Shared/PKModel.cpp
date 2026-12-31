#include "PKModel.h"
#include <algorithm>
#include <cmath>
#include <limits>

namespace HRTPK
{
    namespace
    {
        // Keep the Android executable constants, including VD_PER_KG=2.0.
        // Some upstream comments describe different values; formulas win here.
        const double volumeLPerKG = 2.0;
        const double clear = 0.41;
        const double clearInjection = 0.041;
        const double depotCorrection = 1.0;
        const double oralF = 0.03;
        const double oralE2 = 0.32;
        const double oralEV = 0.05;
        const double sublingualAbsorption = 1.8;
        // Index order: E2, EB, EV, EC, EN. E2 entries reproduce map fallbacks.
        const double weights[] = { 272.38, 376.50, 356.50, 396.58, 384.56 };
        const double fraction[] = { 1.0, 0.90, 0.40, 0.229164549, 0.05 };
        const double fast[] = { 0.0, 0.144, 0.0216, 0.005035046, 0.0010 };
        const double slow[] = { 0.0, 0.114, 0.0138, 0.004510574, 0.0050 };
        const double formation[] = { 0.08, 0.10922376473734707, 0.062258288229969413, 0.117255838, 0.12 };
        const double hydrolysis[] = { 0.0, 0.090, 0.070, 0.045, 0.015 };
        const double thetaByTier[] = { 0.01, 0.04, 0.11, 0.18 };

        double Clamp(double value) { return std::max(0.0, std::min(value, 1.0)); }

        double Theta(const Event& event)
        {
            auto explicitTheta = event.extras.find("SUBLINGUAL_THETA");
            if (explicitTheta != event.extras.end()) { return Clamp(explicitTheta->second); }
            auto tier = event.extras.find("SUBLINGUAL_TIER");
            if (tier != event.extras.end())
            {
                // Kotlin Double.toInt truncates toward zero; unknown codes use STANDARD.
                double code = std::trunc(tier->second);
                if (code >= 0 && code <= 3) { return thetaByTier[static_cast<int>(code)]; }
            }
            return 0.11;
        }

        struct PreparedEvent
        {
            Route route;
            double start, dose, wearH;
            Parameters parameters;

            double Amount(double time) const
            {
                double tau = time - start;
                if (tau < 0) { return 0; }
                switch (route)
                {
                case Route::Injection: return Injection(tau, dose, parameters);
                case Route::Oral:
                case Route::Gel: return OneCompartment(tau, dose, parameters);
                case Route::Sublingual: return parameters.k2 > 0 ? DualAbsMixed(tau, dose, parameters) : DualAbs(tau, dose, parameters);
                case Route::PatchApply: return Patch(tau, dose, wearH, parameters);
                default: return 0;
                }
            }
        };
    }

    Parameters Resolve(const Event& event)
    {
        Parameters p = {};
        p.k3 = event.route == Route::Injection ? clearInjection : clear;
        int ester = static_cast<int>(event.ester);
        switch (event.route)
        {
        case Route::Injection:
            p.fracFast = fraction[ester];
            p.k1Fast = fast[ester] * depotCorrection;
            p.k1Slow = slow[ester] * depotCorrection;
            p.k2 = hydrolysis[ester];
            p.F = formation[ester] * (ester == 0 ? 1.0 : 272.38 / weights[ester]);
            p.fFast = p.fSlow = p.F;
            break;
        case Route::PatchApply:
        {
            p.fracFast = p.F = p.fFast = p.fSlow = 1;
            auto rate = event.extras.find("RELEASE_RATE_UG_PER_DAY");
            if (rate != event.extras.end()) { p.rateMGh = rate->second / 24000.0; }
            else { p.k1Fast = 0.0075; }
            break;
        }
        case Route::Gel:
            p.fracFast = 1;
            // Android's current gel model intentionally ignores AREA_CM2.
            p.k1Fast = event.doseMG > 0 ? 0.022 : 0;
            p.F = p.fFast = p.fSlow = event.doseMG > 0 ? 0.05 : 0;
            break;
        case Route::Oral:
            p.fracFast = 1;
            p.k1Fast = event.ester == Ester::EV ? oralEV : oralE2;
            p.k2 = event.ester == Ester::EV ? hydrolysis[2] : 0;
            p.F = p.fFast = p.fSlow = oralF;
            break;
        case Route::Sublingual:
            p.fracFast = Theta(event);
            p.k1Fast = sublingualAbsorption;
            p.k1Slow = event.ester == Ester::EV ? oralEV : oralE2;
            p.k2 = event.ester == Ester::EV ? hydrolysis[2] : 0;
            p.F = p.fFast = 1;
            p.fSlow = oralF;
            break;
        default: break;
        }
        return p;
    }

    double Analytic3C(double tau, double doseMG, double F, double k1, double k2, double k3)
    {
        if (k1 <= 0 || doseMG <= 0) { return 0; }
        double k1k2 = k1 - k2, k1k3 = k1 - k3, k2k3 = k2 - k3;
        // Preserve the Android degenerate-rate behavior rather than change the model.
        if (std::abs(k1k2) < 1e-9 || std::abs(k1k3) < 1e-9 || std::abs(k2k3) < 1e-9) { return 0; }
        double term1 = std::exp(-k1 * tau) / (k1k2 * k1k3);
        double term2 = std::exp(-k2 * tau) / (-k1k2 * k2k3);
        double term3 = std::exp(-k3 * tau) / (k1k3 * k2k3);
        return doseMG * F * k1 * k2 * (term1 + term2 + term3);
    }

    double Bateman(double doseMG, double F, double ka, double ke, double time)
    {
        if (doseMG <= 0 || ka <= 0) { return 0; }
        if (std::abs(ka - ke) < 1e-9) { return doseMG * F * ka * time * std::exp(-ke * time); }
        return doseMG * F * ka / (ka - ke) * (std::exp(-ke * time) - std::exp(-ka * time));
    }

    double DualAbs3C(double tau, double doseMG, const Parameters& p)
    {
        if (doseMG <= 0) { return 0; }
        double f = Clamp(p.fracFast);
        return Analytic3C(tau, doseMG * f, p.fFast, p.k1Fast, p.k2, p.k3) +
            Analytic3C(tau, doseMG * (1 - f), p.fSlow, p.k1Slow, p.k2, p.k3);
    }

    double DualAbsMixed(double tau, double doseMG, const Parameters& p)
    {
        if (doseMG <= 0) { return 0; }
        double f = Clamp(p.fracFast);
        return Analytic3C(tau, doseMG * f, p.fFast, p.k1Fast, p.k2, p.k3) +
            Bateman(doseMG * (1 - f), p.fSlow, p.k1Slow, p.k3, tau);
    }

    double DualAbs(double tau, double doseMG, const Parameters& p)
    {
        if (doseMG <= 0) { return 0; }
        double f = Clamp(p.fracFast);
        return Bateman(doseMG * f, p.fFast, p.k1Fast, p.k3, tau) +
            Bateman(doseMG * (1 - f), p.fSlow, p.k1Slow, p.k3, tau);
    }

    double Injection(double tau, double doseMG, const Parameters& p)
    {
        double doseFast = doseMG * p.fracFast;
        double doseSlow = doseMG * (1 - p.fracFast);
        return Analytic3C(tau, doseFast, p.F, p.k1Fast, p.k2, p.k3) +
            Analytic3C(tau, doseSlow, p.F, p.k1Slow, p.k2, p.k3);
    }

    double OneCompartment(double tau, double doseMG, const Parameters& p)
    {
        return Bateman(doseMG, p.F, p.k1Fast, p.k3, tau);
    }

    double Patch(double tau, double doseMG, double wearH, const Parameters& p)
    {
        if (p.rateMGh > 0)
        {
            if (tau <= wearH) { return p.rateMGh / p.k3 * (1 - std::exp(-p.k3 * tau)); }
            double atRemoval = p.rateMGh / p.k3 * (1 - std::exp(-p.k3 * wearH));
            return atRemoval * std::exp(-p.k3 * (tau - wearH));
        }
        double underPatch = Bateman(doseMG, p.F, p.k1Fast, p.k3, tau);
        if (tau > wearH)
        {
            double atRemoval = Bateman(doseMG, p.F, p.k1Fast, p.k3, wearH);
            return atRemoval * std::exp(-p.k3 * (tau - wearH));
        }
        return underPatch;
    }

    Result Simulate(const std::vector<Event>& events, double bodyWeightKG, double startTimeH, double endTimeH, int numberOfSteps)
    {
        Result result;
        result.auc = 0;
        double volumeML = volumeLPerKG * bodyWeightKG * 1000;
        if (startTimeH >= endTimeH || numberOfSteps <= 1 || volumeML <= 0) { return result; }
        std::vector<PreparedEvent> models;
        models.reserve(events.size());
        for (const auto& event : events)
        {
            if (event.route == Route::PatchRemove) { continue; }
            PreparedEvent model;
            model.route = event.route;
            model.start = event.timeH;
            model.dose = event.doseMG;
            model.parameters = Resolve(event);
            model.wearH = (std::numeric_limits<double>::max)() - event.timeH;
            if (event.route == Route::PatchApply)
            {
                // Match firstOrNull in the original input order. Auto mode sorts first.
                for (const auto& other : events)
                {
                    if (other.route == Route::PatchRemove && other.timeH > event.timeH)
                    {
                        model.wearH = other.timeH - event.timeH;
                        break;
                    }
                }
            }
            models.push_back(model);
        }
        result.timeH.reserve(numberOfSteps);
        result.concPGmL.reserve(numberOfSteps);
        double stepSize = (endTimeH - startTimeH) / (numberOfSteps - 1);
        for (int i = 0; i < numberOfSteps; ++i)
        {
            double time = startTimeH + i * stepSize;
            double amountMG = 0;
            for (const auto& model : models) { amountMG += model.Amount(time); }
            double concentration = amountMG * 1e9 / volumeML;
            result.timeH.push_back(time);
            result.concPGmL.push_back(concentration);
            if (i > 0) { result.auc += 0.5 * (concentration + result.concPGmL[i - 1]) * stepSize; }
        }
        return result;
    }

    Result SimulateAuto(std::vector<Event> events, double bodyWeightKG, int numberOfSteps)
    {
        if (events.empty()) { Result empty; empty.auc = 0; return empty; }
        std::stable_sort(events.begin(), events.end(), [](const Event& a, const Event& b) { return a.timeH < b.timeH; });
        return Simulate(events, bodyWeightKG, events.front().timeH - 24.0, events.back().timeH + 24.0 * 14, numberOfSteps);
    }

    bool Result::Concentration(double hour, double& value) const
    {
        if (timeH.empty() || timeH.size() != concPGmL.size()) { return false; }
        if (hour <= timeH.front()) { value = concPGmL.front(); return true; }
        if (hour >= timeH.back()) { value = concPGmL.back(); return true; }
        size_t low = 0, high = timeH.size() - 1;
        while (high - low > 1)
        {
            size_t mid = (low + high) / 2;
            if (timeH[mid] == hour) { value = concPGmL[mid]; return true; }
            if (timeH[mid] < hour) { low = mid; }
            else { high = mid; }
        }
        double t0 = timeH[low], t1 = timeH[high], c0 = concPGmL[low], c1 = concPGmL[high];
        value = t1 <= t0 ? c0 : c0 + (c1 - c0) * ((hour - t0) / (t1 - t0));
        return true;
    }
}
