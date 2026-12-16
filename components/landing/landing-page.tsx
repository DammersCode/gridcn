import Link from "next/link";
import type { ReactNode } from "react";
import { InstallCommand } from "@/components/install-command";
import { gitConfig } from "@/lib/shared";
import { CLIENT_CODE, HEADLINE, SERVER_CODE, SUBLINE } from "./data";
import { Code } from "./code";
import { HeroGrid } from "./hero-grid";
import { addOnTiles, kitTiles } from "./items";
import { HeroActions, ReleaseBadge } from "./hero";
import { DataModesLink, Faq, focus, PerfStats, ServerHighlights, SiteLink } from "./parts";

const tile = `flex h-full flex-col gap-1 p-3 transition-colors hover:bg-muted ${focus}`;
const repo = `https://github.com/${gitConfig.user}/${gitConfig.repo}`;

const installFit = "min-w-0 [&_pre]:whitespace-pre-wrap [&_pre]:break-all max-sm:[&_button]:min-h-10 max-sm:[&_button]:min-w-10";

function Panel({ id, title, intro, children }: { id: string; title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className={`flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-4`}>
      <div>
        <h2 id={id} className="text-xl font-semibold tracking-tight sm:text-2xl">
          {title}
        </h2>
        {intro && <p className="mt-1 max-w-prose text-base leading-relaxed text-muted-foreground">{intro}</p>}
      </div>
      {children}
    </section>
  );
}

function TileGrid({ children, className }: { children: ReactNode; className: string }) {
  return <ul className={`grid gap-px overflow-hidden rounded-lg border bg-border ${className}`}>{children}</ul>;
}

function Hero() {
  return (
    <section aria-labelledby="hero" className="grid gap-x-8 gap-y-4 rounded-lg border bg-card p-6 sm:p-7 lg:grid-cols-[1.1fr_1fr]">
      <div className="flex min-w-0 flex-col items-center gap-3 text-center lg:col-start-1 lg:row-start-1 lg:items-start lg:text-start">
        <ReleaseBadge />
        <h1 id="hero" className="text-3xl font-bold tracking-tight sm:text-5xl">
          {HEADLINE}
        </h1>
        <p className="text-base font-medium sm:text-xl">{SUBLINE}</p>
        <HeroActions className="justify-center lg:justify-start" />
      </div>
      <div className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
        <HeroGrid />
      </div>
      <div className="flex min-w-0 flex-col items-center gap-2 text-center lg:col-start-1 lg:row-start-2 lg:items-start lg:text-start">
        <div className={`w-full max-w-md text-start ${installFit}`}>
          <InstallCommand item="data-grid" label="Install command for data-grid" />
        </div>
        <p className="text-sm text-muted-foreground">
          Needs a shadcn/ui project, React 19 and Tailwind CSS 4.{" "}
          <Link href="/docs/learning-path/install-gridcn" className="inline-flex min-h-10 items-center underline underline-offset-4">
            Install guide
          </Link>
        </p>
      </div>
    </section>
  );
}

function KitPanel() {
  return (
    <Panel id="kit" title="What you get" intro="Everything below ships free, in the core or as an add-on.">
      <TileGrid className="grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
        {kitTiles.map(({ icon: Icon, title, text, href }) => (
          <li key={title} className="bg-card">
            <Link href={href} className={tile}>
              <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
              <h3 className="text-sm font-medium">{title}</h3>
              <span className="text-sm leading-relaxed text-muted-foreground">{text}</span>
            </Link>
          </li>
        ))}
      </TileGrid>
    </Panel>
  );
}

function StartPanel() {
  return (
    <Panel id="start" title="Your first grid" intro="Run the install command, then add this file. The grid needs a bounded height, here h-96.">
      <Code code={CLIENT_CODE} label="Client grid example" />
      <Link href="/docs/learning-path/render-your-first-grid" className="inline-flex min-h-10 items-center text-sm underline underline-offset-4">
        Render your first grid, step by step
      </Link>
    </Panel>
  );
}

function ServerPanel() {
  return (
    <Panel id="server" title="Server mode" intro="The same grid shows a local array or rows from your server. The grid sends the sort, the filter and the search text. You answer with rows.">
      <Code code={SERVER_CODE} label="Server rows example" />
      <ServerHighlights />
      <DataModesLink>Which feature works in which data mode</DataModesLink>
    </Panel>
  );
}

function PerfPanel() {
  return (
    <Panel id="perf" title="Performance">
      <PerfStats />
    </Panel>
  );
}

function AgentsPanel() {
  return (
    <Panel id="agents" title="Skills for your coding agent" intro="Five skills for Claude Code, Cursor, Codex and other agents. Each one is a step-by-step procedure for one gridcn task.">
      <div className={`w-full max-w-md ${installFit}`}>
        <InstallCommand command="skills add DammersCode/gridcn" label="Install command for agent skills" />
      </div>
      <Link href="/docs/try-automate/use-agent-skills" className="inline-flex min-h-10 items-center text-sm underline underline-offset-4">
        What each skill does
      </Link>
    </Panel>
  );
}

function AddOnsPanel() {
  return (
    <Panel id="addons" title="Add-ons" intro="Each tile is a separate registry item. Install only the ones you want.">
      <TileGrid className="grid-cols-2 sm:grid-cols-3 xl:grid-cols-6">
        {addOnTiles.map(({ icon: Icon, title, href }) => (
          <li key={title} className="bg-card">
            <Link
              href={href}
              className={`flex h-full min-h-16 flex-col items-center justify-center gap-1.5 p-2 text-center text-sm transition-colors hover:bg-muted ${focus}`}
            >
              <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
              {title}
            </Link>
          </li>
        ))}
      </TileGrid>
      <Link href="/docs/fit-features/add-ons-a-z" className="inline-flex min-h-10 items-center text-sm underline underline-offset-4">
        Every add-on, A to Z
      </Link>
    </Panel>
  );
}

function FaqPanel() {
  return (
    <Panel id="faq" title="Questions">
      <Faq />
    </Panel>
  );
}

export function FooterLinks() {
  const links = [
    { label: "Docs", href: "/docs" },
    { label: "Accessibility gaps", href: "/docs/accessibility/accessibility-gaps" },
    { label: "License", href: "/docs/support-upgrades/license-credits" },
    { label: "Changelog", href: `${repo}/blob/${gitConfig.branch}/CHANGELOG.md` },
    { label: "GitHub", href: repo },
  ];
  return (
    <footer className="relative z-10 mx-auto flex w-full max-w-5xl justify-center px-4 pb-12 sm:px-6">
      <nav aria-label="Site links" className="flex w-full flex-wrap justify-center gap-x-4 rounded-lg border bg-card px-4 text-sm">
        {links.map((l) => (
          <SiteLink key={l.label} href={l.href} className={`inline-flex min-h-10 items-center underline underline-offset-4 ${focus}`}>
            {l.label}
          </SiteLink>
        ))}
      </nav>
    </footer>
  );
}

const group = "flex flex-col gap-4";

export function LandingPage() {
  return (
    <div className="relative z-10 flex w-full max-w-5xl flex-col gap-12 px-4 pb-6 pt-6 sm:px-6">
      <Hero />
      <div className={group}>
        <KitPanel />
      </div>
      <div className={group}>
        <PerfPanel />
        <StartPanel />
        <ServerPanel />
      </div>
      <div className={group}>
        <AddOnsPanel />
        <AgentsPanel />
        <FaqPanel />
      </div>
    </div>
  );
}
