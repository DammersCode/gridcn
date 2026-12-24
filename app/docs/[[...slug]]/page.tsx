import { getPageImage, getPageMarkdownUrl, source } from '@/lib/source';
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  MarkdownCopyButton,
  ViewOptionsPopover,
} from 'fumadocs-ui/layouts/docs/page';
import { notFound } from 'next/navigation';
import { getMDXComponents } from '@/components/mdx';
import type { Metadata } from 'next';
import { createRelativeLink } from 'fumadocs-ui/mdx';
import { gitConfig } from '@/lib/shared';
import { getStepPosition } from '@/lib/step-position';
import { footerItems } from '@/lib/slim-page-tree';

// an unknown slug is a static 404, never an on-demand render that writes to the ISR cache
export const dynamicParams = false;

// fumadocs sets this on the contents list, which arrives after the article: a long page first painted too wide, then jumped
const reserveContentsColumn = 'xl:layout:[--fd-toc-width:268px]';

export default async function Page(props: PageProps<'/docs/[[...slug]]'>) {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  const MDX = page.data.body;
  const markdownUrl = getPageMarkdownUrl(page).url;
  const tree = source.getPageTree();
  const position = page.data.type === 'step' ? getStepPosition(tree, page.url) : undefined;

  return (
    // the layout's tree has no page descriptions, so the footer gets its neighbours from the full tree
    <DocsPage
      className={page.data.full ? undefined : reserveContentsColumn}
      toc={page.data.toc}
      full={page.data.full}
      footer={{ items: footerItems(tree, page.url) }}
    >
      <DocsTitle>{page.data.title}</DocsTitle>
      {position && <p className="text-sm text-muted-foreground">Step {position.step} of {position.total}</p>}
      <DocsDescription className="mb-0">{page.data.description}</DocsDescription>
      <div className="flex flex-row gap-2 items-center border-b pb-6">
        <MarkdownCopyButton markdownUrl={markdownUrl} />
        <ViewOptionsPopover
          markdownUrl={markdownUrl}
          githubUrl={`https://github.com/${gitConfig.user}/${gitConfig.repo}/blob/${gitConfig.branch}/content/docs/${page.path}`}
        />
      </div>
      <DocsBody>
        <MDX
          components={getMDXComponents({
            // this allows you to link to other pages with relative file paths
            a: createRelativeLink(source, page),
          })}
        />
      </DocsBody>
    </DocsPage>
  );
}

export async function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata(props: PageProps<'/docs/[[...slug]]'>): Promise<Metadata> {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  return {
    title: page.data.title,
    description: page.data.description,
    openGraph: {
      images: getPageImage(page).url,
    },
  };
}
