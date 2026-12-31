#pragma once

#include <map>
#include <string>
#include <vector>

// Direct port of the Android pk package. Time is absolute Unix hours,
// doses are the stored doseMG values, and concentrations are pg/mL.
namespace HRTPK
{
    enum class Route { Injection, Oral, Sublingual, Gel, PatchApply, PatchRemove, Antiandrogen };
    enum class Ester { E2, EB, EV, EC, EN };

    struct Event
    {
        Route route;
        Ester ester;
        double timeH;
        double doseMG;
        std::map<std::string, double> extras;
    };

    struct Parameters
    {
        double fracFast, k1Fast, k1Slow, k2, k3, F, rateMGh, fFast, fSlow;
    };

    struct Result
    {
        std::vector<double> timeH;
        std::vector<double> concPGmL;
        double auc;
        bool Concentration(double hour, double& value) const;
    };

    Parameters Resolve(const Event& event);
    double Analytic3C(double tau, double doseMG, double F, double k1, double k2, double k3);
    double Bateman(double doseMG, double F, double ka, double ke, double time);
    double DualAbs3C(double tau, double doseMG, const Parameters& parameters);
    double DualAbsMixed(double tau, double doseMG, const Parameters& parameters);
    double DualAbs(double tau, double doseMG, const Parameters& parameters);
    double Injection(double tau, double doseMG, const Parameters& parameters);
    double OneCompartment(double tau, double doseMG, const Parameters& parameters);
    double Patch(double tau, double doseMG, double wearH, const Parameters& parameters);
    Result Simulate(const std::vector<Event>& events, double bodyWeightKG, double startTimeH, double endTimeH, int numberOfSteps);
    Result SimulateAuto(std::vector<Event> events, double bodyWeightKG, int numberOfSteps);
}
