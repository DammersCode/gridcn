import { source } from '@/lib/source';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { baseOptions } from '@/lib/layout.shared';
import { GitHubStarsLive } from '@/components/github-stars-live';
import { ThemeToggle } from '@/components/theme-toggle';
import { DocsSidebarFolder, DocsSidebarItem } from '@/components/docs-sidebar';
import { gitConfig } from '@/lib/shared';
import { getDocsTabs } from '@/lib/docs-tabs';
import { slimPageTree } from '@/lib/slim-page-tree';
import { SiteProvider } from '../site-provider';

export default function Layout({ children }: LayoutProps<'/docs'>) {
  const tree = slimPageTree(source.getPageTree());
  return (
    <SiteProvider>
      <DocsLayout
        tree={tree}
        tabs={getDocsTabs(tree)}
        {...baseOptions()}
        githubUrl={undefined}
        links={[]}
        themeSwitch={{ enabled: false }}
        sidebar={{
          // each prefetched link reads one prerendered page, and the sidebar shows dozens of links
          prefetch: false,
          components: { Item: DocsSidebarItem, Folder: DocsSidebarFolder },
          // githubUrl/themeSwitch are suppressed above, so the whole toolbar lives in this footer row.
          footer: (
            // fumadocs renders the footer inside a children array - React wants a key here.
            <div key="sidebar-footer" className="flex items-center gap-2">
              <a
                href="/llms.txt"
                className="text-muted-foreground hover:text-foreground text-xs"
              >
                llms.txt
              </a>
              <div className="ms-auto flex items-center gap-1.5">
                <ThemeToggle />
                <GitHubStarsLive repo={`${gitConfig.user}/${gitConfig.repo}`} />
              </div>
            </div>
          ),
        }}
      >
        {children}
      </DocsLayout>
    </SiteProvider>
  );
}
