'use client';

import Link from 'next/link';
import dynamic from 'next/dynamic';
import { FAQ } from '@/components/ui/FAQ';
import { productFAQs } from '@/data/faqs/products';
import { DemoTracker } from '@/components/demos/DemoTracker';
import { LiveDemoOnly, DemoCtaLabel } from '@/components/demos/LiveDemoOnly';

const AdmissionsAssistantDemo = dynamic(
  () => import('@/components/demos/AdmissionsAssistantDemo'),
  {
    ssr: false,
    loading: () => (
      <div className="h-[600px] bg-slate-100 rounded-2xl flex items-center justify-center">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-slate-600">Loading demo...</p>
        </div>
      </div>
    )
  }
);

function ProductHero() {
  return (
    <section className="py-16 bg-gradient-to-br from-blue-600 via-blue-700 to-indigo-700">
      <div className="container-wide">
        <div className="max-w-4xl">
          <nav className="flex items-center gap-2 text-blue-200 text-sm mb-8">
            <Link href="/products" className="hover:text-white">Products</Link>
            <span>/</span>
            <span className="text-white">AI Admissions Assistant</span>
          </nav>

          <div className="flex items-start gap-6">
            <span className="text-6xl">🎓</span>
            <div>
              <h1 className="text-4xl md:text-5xl font-bold text-white mb-4">
                AI Admissions Assistant
              </h1>
              <p className="text-xl text-blue-100 mb-6">
                24/7 prospective student support, AI-powered application review,
                document verification, and enrollment prediction for universities.
              </p>
              <div className="flex flex-wrap gap-4">
                <a
                  href="#demo"
                  className="px-6 py-3 bg-white text-blue-600 font-semibold rounded-xl hover:bg-blue-50 transition"
                >
                  <DemoCtaLabel productId="admissions-assistant" />
                </a>
                <Link
                  href="/contact?product=admissions-assistant"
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
    { value: '80%', label: 'Inquiry response automation', icon: '💬' },
    { value: '60%', label: 'Faster application review', icon: '⏱️' },
    { value: '95%', label: 'Document verification accuracy', icon: '✅' },
    { value: '+12%', label: 'Yield rate improvement', icon: '📈' }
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
        <LiveDemoOnly productId="admissions-assistant">
        <div className="text-center mb-8">
          <span className="inline-flex items-center gap-2 bg-blue-100 text-blue-700 px-4 py-1 rounded-full text-sm font-medium mb-4">
            <span className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
            Live Demo
          </span>
          <h2 className="text-3xl font-bold text-slate-900 mb-2">
            Try It Now
          </h2>
          <p className="text-slate-600 max-w-xl mx-auto">
            Experience the AI chatbot, application review system, and enrollment analytics.
          </p>
        </div>
        </LiveDemoOnly>

        <div className="max-w-6xl mx-auto">
          <DemoTracker productId="admissions-assistant" productTitle="AI Admissions Assistant">
            <AdmissionsAssistantDemo />
          </DemoTracker>
        </div>

        <div className="text-center mt-8">
          <Link
            href="/contact?product=admissions-assistant&demo=true"
            className="inline-flex items-center gap-2 text-blue-600 font-medium hover:text-blue-700"
          >
            See how it works with your admissions data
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
      title: '24/7 Student Chatbot',
      description: 'Instant answers to prospective student questions about programs, deadlines, and requirements.',
      icon: '💬'
    },
    {
      title: 'AI Application Review',
      description: 'Automated scoring and flagging of applications based on your criteria.',
      icon: '📋'
    },
    {
      title: 'Document Verification',
      description: 'AI-powered transcript and document authentication with fraud detection.',
      icon: '📄'
    },
    {
      title: 'Enrollment Prediction',
      description: 'Predict yield rates and identify high-probability enrollees.',
      icon: '📊'
    },
    {
      title: 'Interview Scheduling',
      description: 'Automated scheduling and reminders for admissions interviews.',
      icon: '📅'
    },
    {
      title: 'CRM Integration',
      description: 'Connect with Slate, Salesforce, and other enrollment management systems.',
      icon: '🔌'
    }
  ];

  return (
    <section className="py-16 bg-white">
      <div className="container-wide">
        <div className="text-center mb-12">
          <h2 className="text-3xl font-bold text-slate-900 mb-4">Features</h2>
          <p className="text-xl text-slate-600">Complete admissions automation suite</p>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-8 max-w-5xl mx-auto">
          {features.map((feature, idx) => (
            <div key={idx} className="p-6 rounded-2xl bg-slate-50 hover:bg-blue-50 transition-colors">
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
      title: 'Universities',
      description: 'Streamline undergraduate and graduate admissions with AI-powered review.',
      outcomes: ['Handle 10x more applications', 'Reduce review time by 60%', 'Improve yield rates']
    },
    {
      title: 'Private Schools',
      description: 'Personalized family engagement with multilingual chatbot support.',
      outcomes: ['24/7 inquiry response', 'Automated follow-ups', 'Better family experience']
    },
    {
      title: 'Graduate Programs',
      description: 'Specialized review for research experience, publications, and fit assessment.',
      outcomes: ['Faculty time savings', 'Consistent evaluation', 'Better candidate matching']
    }
  ];

  return (
    <section className="py-16 bg-slate-900 text-white">
      <div className="container-wide">
        <div className="text-center mb-12">
          <h2 className="text-3xl font-bold mb-4">Who Uses This</h2>
          <p className="text-xl text-slate-300">Trusted by admissions offices nationwide</p>
        </div>

        <div className="grid md:grid-cols-3 gap-8 max-w-5xl mx-auto">
          {useCases.map((useCase, idx) => (
            <div key={idx} className="bg-white/10 backdrop-blur-sm rounded-2xl p-6 border border-white/10">
              <h3 className="text-xl font-semibold mb-3">{useCase.title}</h3>
              <p className="text-slate-300 mb-4">{useCase.description}</p>
              <ul className="space-y-2">
                {useCase.outcomes.map((outcome, i) => (
                  <li key={i} className="flex items-center gap-2 text-sm text-slate-200">
                    <svg className="w-4 h-4 text-blue-400" fill="currentColor" viewBox="0 0 20 20">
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

function FAQSection() {
  const faqs = productFAQs['admissions-assistant'] || [];
  return (
    <FAQ
      items={faqs}
      title="Frequently Asked Questions"
      description="Common questions about AI Admissions Assistant"
    />
  );
}

function CTASection() {
  return (
    <section className="py-16 bg-gradient-to-br from-blue-600 to-indigo-700">
      <div className="container-wide">
        <div className="max-w-3xl mx-auto text-center text-white">
          <h2 className="text-3xl font-bold mb-4">
            Modernize Your Admissions Process
          </h2>
          <p className="text-xl text-blue-100 mb-8">
            Let AI handle the volume while your team focuses on building relationships.
          </p>
          <div className="flex flex-wrap gap-4 justify-center">
            <Link
              href="/contact?product=admissions-assistant"
              className="px-8 py-4 bg-white text-blue-600 font-semibold rounded-xl hover:bg-slate-100 transition"
            >
              Get Pricing
            </Link>
            <Link
              href="/contact?product=admissions-assistant&demo=true"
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
    { title: 'Student Success Predictor', href: '/products/student-success-predictor', icon: '🔮' },
    { title: 'Student Analytics Dashboard', href: '/products/analytics-dashboard', icon: '📈' },
    { title: 'Career Pathways AI', href: '/products/career-pathways', icon: '🛤️' }
  ];

  return (
    <section className="py-16 bg-white">
      <div className="container-wide">
        <h2 className="text-2xl font-bold text-slate-900 text-center mb-8">
          Related Products
        </h2>
        <div className="grid md:grid-cols-3 gap-6 max-w-3xl mx-auto">
          {related.map((product, idx) => (
            <Link
              key={idx}
              href={product.href}
              className="flex items-center gap-3 p-4 bg-slate-50 rounded-xl hover:shadow-lg transition-shadow"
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

export default function AdmissionsAssistantPage() {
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
