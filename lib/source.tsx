import { docs } from 'collections/server';
import { loader } from 'fumadocs-core/source';
import { lucideIconsPlugin } from 'fumadocs-core/source/lucide-icons';
import { toAgentMarkdown, type LlmsMarkdownResolvers } from './llms-markdown';
import { groupDefaultKeymap } from './default-keymap-groups';
import { defaultIconFor } from './docs-icons';
import { docsContentRoute, docsImageRoute, docsRoute } from './shared';

// See https://fumadocs.dev/docs/headless/source-api for more info
export const source = loader({
  baseUrl: docsRoute,
  source: docs.toFumadocsSource(),
  plugins: [
    {
      name: 'gridcn:default-icon',
      transformPageTree: {
        file(node, filePath) {
          node.icon ??= defaultIconFor(filePath) as never;
          return node;
        },
        folder(node, _dir, metaPath) {
          node.icon ??= defaultIconFor(metaPath) as never;
          return node;
        },
      },
    },
    lucideIconsPlugin(),
  ],
});

export function getPageImage(page: (typeof source)['$inferPage']) {
  const segments = [...page.slugs, 'image.png'];

  return {
    segments,
    url: `${docsImageRoute}/${segments.join('/')}`,
  };
}

export function getPageMarkdownUrl(page: (typeof source)['$inferPage']) {
  const segments = [...page.slugs, 'content.md'];

  return {
    segments,
    url: `${docsContentRoute}/${segments.join('/')}`,
  };
}

const resolvers: LlmsMarkdownResolvers = {
  async typeTable(path, name) {
    // The generator loads the TypeScript compiler, and the search function imports this file on every cold start.
    const { getTypeGenerator } = await import('./type-generator');
    const docs = await getTypeGenerator().generateTypeTable({ path, name });
    return docs.flatMap((doc) =>
      doc.entries.map((entry) => ({
        name: entry.name,
        type: entry.required ? entry.type : entry.type.replace(/ \| undefined$/, ''),
        required: entry.required,
        defaultValue: entry.tags.find((tag) => tag.name === 'default')?.text,
        description: entry.description,
      })),
    );
  },
  keymap() {
    return groupDefaultKeymap()
      .map(({ category, rows }) => {
        const bullets = rows.map((row) => `- ${row.label}: ${row.bindings.map((binding) => `\`${binding}\``).join(', ')}`);
        return [`**${category}**`, '', ...bullets].join('\n');
      })
      .join('\n\n');
  },
};

export async function getLLMText(page: (typeof source)['$inferPage']) {
  const processed = await toAgentMarkdown(await page.data.getText('processed'), resolvers);

  return `# ${page.data.title} (${page.url})

${processed}`;
}
