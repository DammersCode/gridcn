import defaultMdxComponents from 'fumadocs-ui/mdx';
import { Step, Steps } from 'fumadocs-ui/components/steps';
import { File, Files, Folder } from 'fumadocs-ui/components/files';
import { Tabs, TabsContent, TabsList, TabsTrigger } from 'fumadocs-ui/components/tabs';
import { Accordion, Accordions } from 'fumadocs-ui/components/accordion';
import { CodeSample } from '@/components/code-sample';
import type { ComponentProps } from 'react';
import type { MDXComponents } from 'mdx/types';
import { DocsTab } from '@/components/docs-tab';
import { AutoTypeTable } from '@/components/auto-type-table';
import { ComponentPreview } from '@/components/component-preview';
import { InstallCommand } from '@/components/install-command';
import { ManualInstall } from '@/components/manual-install';
import { KeymapTable } from '@/components/keymap-table';
import { ParityCell, ParityLegend } from '@/components/parity-cell';
import { SkillInstall } from '@/components/skill-install';
import { BenchmarkButton } from '@/components/benchmark-button';


export function getMDXComponents(components?: MDXComponents) {
  return {
    ...defaultMdxComponents,
    pre: CodeSample,
    table: (props: ComponentProps<'table'>) => (
      <div tabIndex={0} className="relative overflow-auto supports-[animation-timeline:scroll()]:scroll-fade-x prose-no-margin my-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <table {...props} />
      </div>
    ),
    AutoTypeTable,
    ComponentPreview,
    InstallCommand,
    ManualInstall,
    KeymapTable,
    SkillInstall,
    BenchmarkButton,
    ParityCell,
    ParityLegend,
    Step,
    Steps,
    File,
    Files,
    Folder,
    Tabs,
    Tab: DocsTab,
    TabsList,
    TabsTrigger,
    TabsContent,
    Accordion,
    Accordions,
    ...components,
  } satisfies MDXComponents;
}

declare global {
  type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
