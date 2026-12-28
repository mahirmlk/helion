import { Atlas } from '@/components/atlas';
import { HeroSection } from '@/components/sections/hero';
import { ProvidersSection } from '@/components/sections/providers';
import { CLISection } from '@/components/sections/cli';
import { DesktopSection } from '@/components/sections/desktop';
import { FeaturesSection } from '@/components/sections/features';
import { DocsSection } from '@/components/sections/docs';
import { CTASection } from '@/components/sections/cta';
import { ModelsSection } from '@/components/sections/models';
import { FAQSection } from '@/components/sections/faq';
import { getDownloads } from '@/lib/downloads';

export default async function Home() {
  return (
    <>
      <HeroSection />
      <ProvidersSection />
      <Atlas>
        <CLISection />
        <DesktopSection />
        <FeaturesSection />
      </Atlas>
      <ModelsSection />
      <CTASection downloads={await getDownloads()} />
      <FAQSection />
      <DocsSection />
    </>
  );
}
