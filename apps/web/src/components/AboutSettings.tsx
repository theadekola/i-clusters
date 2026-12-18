import { documentation } from '../documentation';
import { translate } from '../i18n/locale';
import { productLogo } from '../product-logo';
import BrandIcon from './BrandIcon';
import { brandAssets } from '../brand-assets';
import {
  Cloud,
  Package,
  Link2,
  BookOpen,
  Github,
  Bug,
  Heart,
  Atom,
  Server,
  Container,
  Code2,
  Database,
  Shield,
  FileText,
  Headphones,
  Globe,
  ExternalLink,
  Lock,
} from 'lucide-react';
import { Card, Badge } from './UI';
import UpdateButton from './UpdateButton';
const repository = 'https://github.com/theadekola/i-clusters';
function Block({ title, detail, icon: Icon, children, className = '' }: any) {
  return (
    <Card className={`settings-overview-card about-settings-card ${className}`}>
      <div className="settings-card-heading">
        <span>
          <Icon size={23} />
        </span>
        <div>
          <h2>{title}</h2>
          <p>{detail}</p>
        </div>
      </div>
      {children}
    </Card>
  );
}
function Resource({ href, title, detail, icon: Icon = ExternalLink }: any) {
  return (
    <a className="about-resource" href={href} target="_blank" rel="noopener noreferrer">
      <Icon size={19} />
      <span>
        <b>{title}</b>
        {detail && <small>{detail}</small>}
      </span>
      <ExternalLink size={14} />
    </a>
  );
}
export default function AboutSettings({ data, owner, search }: any) {
  const system = data.system || {},
    visible = (text: string) => (text + ' ' + translate(text)).toLowerCase().includes(search.toLowerCase()),
    fact = (label: string, value: any) => (
      <div className="settings-fact" key={label}>
        <span>{label}</span>
        <b>{value ?? 'Not reported'}</b>
      </div>
    );
  return (
    <div className="about-workspace">
      <div className="about-column">
        {visible('i-Clusters About Proxmox VE Docker TrueNAS instance name description self hosted introduction') && (
          <Block
            title="i-Clusters"
            detail="Your infrastructure, in one interface."
            icon={Cloud}
            className="about-introduction"
          >
            <div className="about-logo" aria-hidden="true">
              <img className="iclusters-product-logo" src={productLogo} alt="" />
            </div>
            <h3>i-Clusters</h3>
            <p>
              A self-hosted interface for managing Proxmox VE environments, virtual machines, LXC containers, Docker and
              TrueNAS. Keep the server names you use in Proxmox VE.
            </p>
            <div className="about-tags">
              <Badge tone="blue">Self-hosted</Badge>
              <Badge tone="purple">Provider APIs</Badge>
              <Badge tone="gray">Built for homelabs</Badge>
            </div>
          </Block>
        )}
        {visible('Credits React Node Express Proxmox Docker TypeScript PostgreSQL Vite open technologies') && (
          <Block title="Credits" detail="Built using these technologies and provider integrations." icon={Heart}>
            <div className="about-credits">
              {[
                [Atom, 'React'],
                [Server, 'Node.js'],
                [Code2, 'Express'],
                [Server, 'Proxmox VE'],
                [Container, 'Docker'],
                [Code2, 'TypeScript'],
                [Database, 'PostgreSQL'],
                [Package, 'Vite'],
              ].map(([Icon, name]: any) => (
                <div key={name}>
                  <BrandIcon
                    brand={
                      (
                        {
                          React: 'react',
                          'Node.js': 'nodedotjs',
                          Express: 'express',
                          'Proxmox VE': 'proxmox',
                          Docker: 'docker',
                          TypeScript: 'typescript',
                          PostgreSQL: 'postgresql',
                          Vite: 'vite',
                        } as any
                      )[name]
                    }
                    size={28}
                  />
                  <span>{name}</span>
                </div>
              ))}
            </div>
            <details>
              <summary>Included operating system logos</summary>
              <div className="os-logo-credit-grid">
                {Object.entries(brandAssets)
                  .filter(([, a]) => a.category === 'os')
                  .map(([id, a]) => (
                    <div key={id}>
                      <BrandIcon brand={id} size={28} />
                      <span>{a.name}</span>
                    </div>
                  ))}
              </div>
            </details>
            <a
              className="settings-card-link asset-license-link"
              href="/assets/brands/NOTICE.txt"
              target="_blank"
              rel="noopener noreferrer"
            >
              Icon sources and licenses
              <ExternalLink size={14} />
            </a>
            <p className="about-thanks">Thanks to the maintainers and communities behind these technologies.</p>
            <small className="settings-note">
              Technology credits do not imply endorsement or change each dependency’s license.
            </small>
          </Block>
        )}
        {visible('License copyright source usage permissions') && (
          <Block title="License" detail="Application licensing information." icon={FileText}>
            {fact('Application license', 'Apache License 2.0')}
            <p>
              Copyright © 2026 The Adekola Labs. The Apache License 2.0 covers the application. Dependencies and
              third-party artwork retain their own licences.
            </p>
            <Resource
              href={`${repository}/blob/main/LICENSE`}
              title="View Apache License 2.0"
              detail="Permissions, copyright notice and warranty disclaimer"
              icon={FileText}
            />
          </Block>
        )}
      </div>
      <div className="about-column">
        {visible('Version Information build date number edition update release') && (
          <Block title="Version Information" detail="Reported application version and update controls." icon={Package}>
            {fact('API version', system.version)}
            {fact('Build number', system.buildNumber || 'Development build')}
            {fact('Build date', system.buildDate ? `${system.buildDate} (UTC)` : 'Not embedded in this build')}
            {fact('Source revision', system.revision || 'Not embedded in this build')}
            {fact('Deployment', 'Self-hosted')}
            {fact(
              'Release channel',
              system.updatePinned === true
                ? 'Source release'
                : system.updateChannel === 'stable'
                  ? 'Stable'
                  : system.updateChannel === 'development'
                    ? system.updateBranch === 'staging'
                      ? 'Development / Staging'
                      : 'Development'
                    : 'Not reported',
            )}
            {fact(
              'Update source',
              system.updatePinned === true
                ? 'Pinned revision'
                : system.updateChannel === 'stable'
                  ? 'GitHub Releases'
                  : system.updateChannel === 'development'
                    ? system.updateBranch
                      ? `${translate('Configured Git upstream')} (${system.updateBranch})`
                      : 'Configured Git upstream'
                    : 'Not reported',
            )}
            {/^[0-9a-f]{7,40}$/i.test(system.revision || '') ? (
              <Resource
                href={`${repository}/commit/${system.revision}/checks`}
                title="Installed revision checks"
                detail={system.revision}
                icon={FileText}
              />
            ) : (
              <Resource
                href={`${repository}/actions/workflows/checks.yml`}
                title="Release verification history"
                detail="View the checks recorded for each source revision"
                icon={FileText}
              />
            )}
            <small className="settings-note">
              Build details are embedded when the API is built and stay unchanged across restarts. Update availability
              is verified through the configured host updater.
            </small>
            {owner ? (
              <div className="about-update">
                <UpdateButton showLabel />
              </div>
            ) : (
              <p className="settings-note">Checking or installing software updates requires an i-Clusters owner.</p>
            )}
          </Block>
        )}

        {visible('Legal privacy terms security permissions policy') && (
          <Block title="Legal" detail="Policies for the self-hosted controller and the public website." icon={Shield}>
            <Resource
              href={`${repository}/blob/main/SECURITY.md`}
              title="Security & Operational Scope"
              detail="Implemented controls and deployment responsibilities"
              icon={Lock}
            />
            <Resource
              href={`${repository}/blob/main/PRIVACY.md`}
              title="Controller Privacy & Data Handling"
              detail="Stored data, external services and operator responsibilities"
              icon={Shield}
            />
            <Resource
              href={`${repository}/blob/main/TERMS.md`}
              title="Controller Terms of Use"
              detail="Self-hosted use, responsibilities and licence scope"
              icon={FileText}
            />
            <Resource href="https://www.i-clusters.com/terms.html" title="Website Terms of Service" icon={FileText} />
            <Resource href="https://www.i-clusters.com/privacy.html" title="Website Privacy Policy" icon={Shield} />
          </Block>
        )}
      </div>
      <div className="about-column">
        {visible('Quick Links documentation GitHub repository issue feature requests Contact Us Support') && (
          <Block title="Quick Links" detail="Useful project resources and links." icon={Link2}>
            <Resource
              href="https://www.i-clusters.com"
              title="i-Clusters Website"
              detail="Product information and news"
              icon={Globe}
            />
            <Resource
              href="https://www.i-clusters.com/support.html"
              title="Contact Us"
              detail="Product help and support"
              icon={Headphones}
            />
            <Resource
              href="https://www.i-clusters.com/donate.html"
              title="Support"
              detail="Support the project"
              icon={Heart}
            />
            <Resource
              href={documentation.index}
              title="Documentation"
              detail="User guides, features and configuration"
              icon={BookOpen}
            />
            <Resource href={repository} title="GitHub Repository" detail="Review the current source" icon={Github} />
            <Resource
              href={`${repository}/issues/new`}
              title="Report an Issue or Request a Feature"
              detail="Describe a problem or propose an improvement"
              icon={Bug}
            />
            <small className="settings-note">
              Use Contact Us for product help. Avoid posting passwords, tokens or private infrastructure details.
            </small>
          </Block>
        )}
      </div>
    </div>
  );
}
