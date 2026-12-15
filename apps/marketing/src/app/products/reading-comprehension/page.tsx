'use client';

import Link from 'next/link';
import dynamic from 'next/dynamic';
import { FAQ } from '@/components/ui/FAQ';
import { productFAQs } from '@/data/faqs/products';
import { DemoTracker } from '@/components/demos/DemoTracker';
import { LiveDemoOnly, DemoCtaLabel } from '@/components/demos/LiveDemoOnly';

const ReadingComprehensionDemo = dynamic(
  () => import('@/components/demos/ReadingComprehensionDemo'),
  {
    ssr: false,
    loading: () => (
      <div className="h-[600px] bg-slate-100 rounded-2xl flex items-center justify-center">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-purple-500 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-slate-600">Loading demo...</p>
        </div>
      </div>
    )
  }
);

function ProductHero() {
  return (
    <section className="py-16 bg-gradient-to-br from-purple-600 via-pink-600 to-purple-700">
      <div className="container-wide">
        <div className="max-w-4xl">
          <nav className="flex items-center gap-2 text-purple-200 text-sm mb-8">
            <Link href="/products" className="hover:text-white">Products</Link>
            <span>/</span>
            <span className="text-white">Reading Comprehension AI</span>
          </nav>

          <div className="flex items-start gap-6">
            <span className="text-6xl">📖</span>
            <div>
              <h1 className="text-4xl md:text-5xl font-bold text-white mb-4">
                Reading Comprehension AI
              </h1>
              <p className="text-xl text-purple-100 mb-6">
                Analyze any passage to generate reading level assessments, vocabulary lists,
                and multi-level comprehension questions automatically.
              </p>
              <div className="flex flex-wrap gap-4">
                <a
                  href="#demo"
                  className="px-6 py-3 bg-white text-purple-600 font-semibold rounded-xl hover:bg-purple-50 transition"
                >
                  <DemoCtaLabel productId="reading-comprehension" />
                </a>
                <Link
                  href="/contact?product=reading-comprehension"
                  className="px-6 py-3 bg-transparent border-2 border-white/50 text-white font-semibold rounded-xl hover:bg-white/10 transition"
                >
                  Get Pricing
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function MetricsSection() {
  const metrics = [
    { value: '95%', label: 'Question quality rating', icon: '🎯' },
    { value: '<10 sec', label: 'Analysis time', icon: '⚡' },
    { value: 'K-12+', label: 'Grade levels', icon: '📚' },
    { value: '5+', label: 'Question types', icon: '❓' }
  ];

  return (
    <section className="py-12 bg-white border-b border-slate-100">
      <div className="container-wide">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-6 max-w-4xl mx-auto">
          {metrics.map((metric, idx) => (
            <div key={idx} className="text-center">
              <span className="text-3xl mb-2 block">{metric.icon}</span>
              <div className="text-3xl font-bold text-slate-900">{metric.value}</div>
              <div className="text-sm text-slate-500">{metric.label}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function DemoSection() {
  return (
    <section id="demo" className="py-16 bg-slate-50">
      <div className="container-wide">
        <LiveDemoOnly productId="reading-comprehension">
        <div className="text-center mb-8">
          <span className="inline-flex items-center gap-2 bg-purple-100 text-purple-700 px-4 py-1 rounded-full text-sm font-medium mb-4">
            <span className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
            Live Demo
          </span>
          <h2 className="text-3xl font-bold text-slate-900 mb-2">
            Try It Now
          </h2>
          <p className="text-slate-600 max-w-xl mx-auto">
            Paste any reading passage to generate analysis and comprehension questions.
          </p>
        </div>
        </LiveDemoOnly>

        <div className="max-w-6xl mx-auto">
          <DemoTracker productId="reading-comprehension" productTitle="Reading Comprehension AI">
            <ReadingComprehensionDemo />
          </DemoTracker>
        </div>

        <div className="text-center mt-8">
          <Link
            href="/contact?product=reading-comprehension&demo=true"
            className="inline-flex items-center gap-2 text-purple-500 font-medium hover:text-purple-600"
          >
            Want to see it with your curriculum? Book a personalized demo
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 8l4 4m0 0l-4 4m4-4H3" />
            </svg>
          </Link>
        </div>
      </div>
    </section>
  );
}

function FeaturesSection() {
  const features = [
    {
      title: 'Reading Level Analysis',
      description: 'Automatic Lexile, Flesch-Kincaid, and grade-level assessment for any text.',
      icon: '📊'
    },
    {
      title: 'Multi-Level Questions',
      description: 'Generate literal, inferential, and evaluative questions aligned to Bloom\'s taxonomy.',
      icon: '❓'
    },
    {
      title: 'Vocabulary Extraction',
      description: 'Identify key terms with definitions and context from the passage.',
      icon: '📝'
    },
    {
      title: 'Text Structure Analysis',
      description: 'Identify organizational patterns: cause/effect, compare/contrast, chronological.',
      icon: '🏗️'
    },
    {
      title: 'Theme Identification',
      description: 'Automatically extract main ideas and themes from any passage.',
      icon: '💡'
    },
    {
      title: 'Differentiated Materials',
      description: 'Generate questions at multiple difficulty levels for the same passage.',
      icon: '🎯'
    }
  ];

  return (
    <section className="py-16 bg-white">
      <div className="container-wide">
        <div className="text-center mb-12">
          <h2 className="text-3xl font-bold text-slate-900 mb-4">Features</h2>
          <p className="text-xl text-slate-600">Complete reading analysis toolkit</p>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-8 max-w-5xl mx-auto">
          {features.map((feature, idx) => (
            <div key={idx} className="p-6 rounded-2xl bg-slate-50 hover:bg-purple-50 transition-colors">
              <span className="text-3xl mb-4 block">{feature.icon}</span>
              <h3 className="text-xl font-semibold text-slate-900 mb-2">{feature.title}</h3>
              <p className="text-slate-600">{feature.description}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function UseCasesSection() {
  const useCases = [
    {
      title: 'Publishers',
      description: 'Generate comprehension materials for textbooks, readers, and supplemental content.',
      outcomes: ['Faster content development', 'Consistent question quality', 'Multiple difficulty levels']
    },
    {
      title: 'ELA Teachers',
      description: 'Create reading assessments from any text—novels, articles, primary sources.',
      outcomes: ['Save preparation time', 'Differentiated instruction', 'Standards alignment']
    },
    {
      title: 'Test Prep Companies',
      description: 'Generate unlimited reading comprehension practice with varied passages.',
      outcomes: ['Fresh practice material', 'ACT/SAT aligned questions', 'Scalable content']
    }
  ];

  return (
    <section className="py-16 bg-slate-900 text-white">
      <div className="container-wide">
        <div className="text-center mb-12">
          <h2 className="text-3xl font-bold mb-4">Who Uses Reading Comprehension AI?</h2>
          <p className="text-xl text-slate-300">Transforming how reading instruction is designed</p>
        </div>

        <div className="grid md:grid-cols-3 gap-8 max-w-5xl mx-auto">
          {useCases.map((useCase, idx) => (
            <div key={idx} className="bg-white/10 backdrop-blur rounded-2xl p-6 border border-white/10">
              <h3 className="text-xl font-semibold mb-3">{useCase.title}</h3>
              <p className="text-slate-300 mb-4">{useCase.description}</p>
              <ul className="space-y-2">
                {useCase.outcomes.map((outcome, i) => (
                  <li key={i} className="flex items-center gap-2 text-sm text-slate-200">
                    <svg className="w-4 h-4 text-purple-400" fill="currentColor" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                    </svg>
                    {outcome}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// FAQ Section
function FAQSection() {
  const faqs = productFAQs['reading-comprehension'] || [];
  return (
    <FAQ
      items={faqs}
      title="Frequently Asked Questions"
      description="Common questions about Reading Comprehension AI"
    />
  );
}

function CTASection() {
  return (
    <section className="py-16 bg-gradient-to-br from-purple-600 to-pink-700">
      <div className="container-wide">
        <div className="max-w-3xl mx-auto text-center text-white">
          <h2 className="text-3xl font-bold mb-4">
            Ready to Transform Reading Instruction?
          </h2>
          <p className="text-xl text-purple-100 mb-8">
            Let&apos;s discuss how Reading Comprehension AI can work for your content.
          </p>
          <div className="flex flex-wrap gap-4 justify-center">
            <Link
              href="/contact?product=reading-comprehension"
              className="px-8 py-4 bg-white text-purple-600 font-semibold rounded-xl hover:bg-slate-100 transition"
            >
              Get Pricing
            </Link>
            <Link
              href="/contact?product=reading-comprehension&demo=true"
              className="px-8 py-4 bg-transparent border-2 border-white/50 text-white font-semibold rounded-xl hover:bg-white/10 transition"
            >
              Book Demo
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

function RelatedProductsSection() {
  const related = [
    { title: 'AI Essay Scoring', href: '/products/essay-ai', icon: '📝' },
    { title: 'Content Authoring AI', href: '/products/content-authoring', icon: '✍️' },
    { title: 'Language Learning AI', href: '/products/language-learning', icon: '🌍' }
  ];

  return (
    <section className="py-16 bg-slate-50">
      <div className="container-wide">
        <h2 className="text-2xl font-bold text-slate-900 text-center mb-8">
          Related Products
        </h2>
        <div className="grid md:grid-cols-3 gap-6 max-w-3xl mx-auto">
          {related.map((product, idx) => (
            <Link
              key={idx}
              href={product.href}
              className="flex items-center gap-3 p-4 bg-white rounded-xl hover:shadow-lg transition-shadow"
            >
              <span className="text-3xl">{product.icon}</span>
              <span className="font-medium text-slate-900">{product.title}</span>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}

export default function ReadingComprehensionPage() {
  return (
    <main className="pt-16">
      <ProductHero />
      <MetricsSection />
      <DemoSection />
      <FeaturesSection />
      <UseCasesSection />
      <FAQSection />
      <CTASection />
      <RelatedProductsSection />
    </main>
  );
}
