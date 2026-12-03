import { Switch, Route, Router } from "wouter";
import { useHashLocation } from "wouter/use-hash-location";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/lib/theme";
import { AppSidebar } from "@/components/AppSidebar";
import NotFound from "@/pages/not-found";
import Dashboard from "@/pages/Dashboard";
import Companies from "@/pages/Companies";
import CompanyDetail from "@/pages/CompanyDetail";
import Compare from "@/pages/Compare";
import SearchPage from "@/pages/SearchPage";
import Evaluations from "@/pages/Evaluations";
import Findings from "@/pages/Findings";
import ValuationTapePage from "@/pages/ValuationTape";
import ImportIicPage from "@/pages/ImportIic";
import Login from "@/pages/Login";
import { useQuery } from "@tanstack/react-query";

function AppRouter() {
  return (
    <div className="flex h-screen overflow-hidden">
      <AppSidebar />
      <main className="flex-1 overflow-hidden flex flex-col">
        <Switch>
          <Route path="/" component={Dashboard} />
          <Route path="/companies" component={Companies} />
          <Route path="/companies/:id" component={CompanyDetail} />
          <Route path="/compare" component={Compare} />
          <Route path="/evaluations" component={Evaluations} />
          <Route path="/findings" component={Findings} />
          <Route path="/valuation-tape" component={ValuationTapePage} />
          <Route path="/search" component={SearchPage} />
          <Route path="/import-iic" component={ImportIicPage} />
          <Route component={NotFound} />
        </Switch>
      </main>
    </div>
  );
}

const API_BASE = "__PORT_5000__".startsWith("__") ? "" : "__PORT_5000__";

/** Shows the login page until /api/auth/me says this browser has a session. */
function AuthGate() {
  const { data, isLoading, refetch } = useQuery<{ authenticated: boolean; gate: string }>({
    queryKey: ["/api/auth/me"],
    queryFn: async () => (await fetch(`${API_BASE}/api/auth/me`)).json(),
  });
  if (isLoading) return <div className="min-h-screen grid place-items-center text-sm text-muted-foreground">Loading…</div>;
  if (!data?.authenticated) {
    if (data?.gate === "unconfigured") {
      return <div className="min-h-screen grid place-items-center text-sm text-muted-foreground p-6 text-center">Sign-in is not configured on this server yet. Ask the portal owner to finish setup.</div>;
    }
    return <Login onSignedIn={() => { queryClient.clear(); refetch(); }} />;
  }
  return <AppRouter />;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ThemeProvider>
          <Toaster />
          <Router hook={useHashLocation}>
            <AuthGate />
          </Router>
        </ThemeProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
