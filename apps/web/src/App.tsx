import { useEffect, useState } from "react";
import { api } from "./api.ts";
import { inboxCount, useLoad, usePoll } from "./lib/hooks.ts";
import { BlueprintsPage } from "./pages/Blueprints.tsx";
import { ChannelsPage } from "./pages/Channels.tsx";
import { InboxPage } from "./pages/Inbox.tsx";
import { ProjectPage } from "./pages/ProjectPage.tsx";
import { ProjectsPage } from "./pages/Projects.tsx";
import { PromptsPage } from "./pages/Prompts.tsx";

/** The address after "#": "/projects/pr_x" -> ["projects", "pr_x"]. */
function useRoute(): string[] {
  const read = () => window.location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onChange = () => setRoute(read());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

const NAV = [
  ["projects", "Dự án"],
  ["channels", "Kênh"],
  ["blueprints", "Blueprint"],
  ["prompts", "Prompt"],
  ["inbox", "Hộp thư LLM"],
] as const;

export function App() {
  const route = useRoute();
  const page = route[0] ?? "projects";
  const status = useLoad(api.status, []).data;
  const waiting = usePoll(inboxCount, 3000) ?? 0;

  return (
    <div className="layout">
      <nav className="nav">
        <div className="brand">Happy Studio</div>
        {NAV.map(([id, label]) => (
          <a key={id} href={`#/${id}`} className={page === id ? "active" : ""}>
            {label}
            {id === "inbox" && waiting > 0 && <span className="badge">{waiting}</span>}
          </a>
        ))}
        {status && (
          <div className="meta">
            LLM: {status.llm.default}{status.llm.model ? ` · ${status.llm.model}` : ""}<br />
            Giọng: {status.tts.default}<br />
            Footage: {status.footage.filter((item) => !item.unavailable).map((item) => item.id).join(", ") || "chưa có"}
          </div>
        )}
      </nav>
      <main className="main">
        {page === "projects" && (route[1] ? <ProjectPage key={route[1]} id={route[1]} tab={route[2]} status={status} /> : <ProjectsPage />)}
        {page === "channels" && <ChannelsPage selected={route[1]} status={status} />}
        {page === "blueprints" && <BlueprintsPage selected={route[1]} status={status} />}
        {page === "prompts" && <PromptsPage key={route[1]} selected={route[1]} />}
        {page === "inbox" && <InboxPage />}
      </main>
    </div>
  );
}
