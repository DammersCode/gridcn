import { HomeLayout } from 'fumadocs-ui/layouts/home';
import { baseOptions } from '@/lib/layout.shared';
import { HomeContainer } from './home-container';
import { SiteProvider } from '../site-provider';

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <SiteProvider>
      <HomeLayout {...baseOptions()} slots={{ container: HomeContainer }}>
        {children}
      </HomeLayout>
    </SiteProvider>
  );
}
