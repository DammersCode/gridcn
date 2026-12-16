import defaultMdxComponents from 'fumadocs-ui/mdx';
import { Step, Steps } from 'fumadocs-ui/components/steps';
import { File, Files, Folder } from 'fumadocs-ui/components/files';
import { Tabs, TabsContent, TabsList, TabsTrigger } from 'fumadocs-ui/components/tabs';
import { Accordion, Accordions } from 'fumadocs-ui/components/accordion';
import { CodeSample } from '@/components/code-sample';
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
import { ScrollTable } from '@/components/scroll-table';


export function getMDXComponents(components?: MDXComponents) {
  return {
    ...defaultMdxComponents,
    pre: CodeSample,
    table: ScrollTable,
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
