import { Navigation } from "@/components/navigation";
import { HeroSection } from "@/components/sections/hero";
import { FeaturesSection } from "@/components/sections/features";
import { ArchitectureSection } from "@/components/sections/architecture";
import { ProvidersSection } from "@/components/sections/providers";
import { CLISection } from "@/components/sections/cli";
import { DocsSection } from "@/components/sections/docs";
import { CTASection } from "@/components/sections/cta";
import { Footer } from "@/components/footer";

export default function Home() {
  return (
    <main className="min-h-screen bg-black">
      <Navigation />
      <HeroSection />
      <FeaturesSection />
      <ArchitectureSection />
      <ProvidersSection />
      <CLISection />
      <DocsSection />
      <CTASection />
      <Footer />
    </main>
  );
}
