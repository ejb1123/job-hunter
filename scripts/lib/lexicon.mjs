// Tech/responsibility lexicon for requirement extraction and evidence matching.
// Each entry: canonical keyword, the aliases that detect it in posting text,
// and bankTerms — strings searched (lowercased) in experience-bank entry skill
// tags and text to find supporting evidence.
//   cap: "partial"  -> a hit can never count better than partial (inference,
//                      not an explicit bank claim) and the row is flagged
//                      needs_review for the foreground session to adjudicate.
//   note            -> carried onto the worksheet row.
// An entry with empty bankTerms is a declared gap: nothing in the bank can
// count as evidence for it (zero fabrication). This list is a starting
// vocabulary for infrastructure roles; tune bankTerms, caps and notes to your
// own bank. scripts/check-lexicon flags every empty-bankTerms entry a live
// bank entry now names. Run it after bank changes; scripts/score-posting
// warns too.

export const TECH = [
  // Networking vendors
  { canon: "cisco", aliases: ["cisco", "ccna", "ccnp", "ccie"], bankTerms: ["cisco", "multi-vendor networking"] },
  { canon: "arista", aliases: ["arista"], bankTerms: ["arista", "multi-vendor networking"] },
  { canon: "juniper", aliases: ["juniper", "junos"], bankTerms: ["juniper", "multi-vendor networking"] },
  { canon: "extreme", aliases: ["extreme networks"], bankTerms: ["extreme", "multi-vendor networking"] },
  { canon: "hpe", aliases: ["hpe", "aruba", "procurve"], bankTerms: ["hpe", "aruba", "multi-vendor networking"] },
  // Firewalls / security appliances
  { canon: "sonicwall", aliases: ["sonicwall"], bankTerms: ["sonicwall"] },
  { canon: "fortinet", aliases: ["fortinet", "fortigate"], bankTerms: ["fortinet", "fortigate"] },
  { canon: "pfsense", aliases: ["pfsense"], bankTerms: ["pfsense"] },
  { canon: "palo alto", aliases: ["palo alto", "panorama"], bankTerms: ["palo alto"] },
  { canon: "firewall", aliases: ["firewall"], bankTerms: ["firewall", "network security"] },
  { canon: "vpn", aliases: ["vpn", "ipsec", "site-to-site", "wireguard", "openvpn"], bankTerms: ["vpn"] },
  // Routing/switching fundamentals
  { canon: "bgp", aliases: ["bgp"], bankTerms: ["bgp"], cap: "partial",
    note: "a BGP mention can mean anything from a lab peering to a WAN design: read the entry before counting it" },
  { canon: "ospf", aliases: ["ospf"], bankTerms: ["ospf"] },
  { canon: "switching/routing", aliases: ["switching", "routing", "layer 2", "layer 3", "l2/l3", "vlan", "spanning tree"], bankTerms: ["multi-vendor networking", "network architecture", "network design", "network infrastructure"] },
  // bankTerms use "ubiquiti", not "unifi": evidence lookup is substring-based
  // and "unifi" false-matches "unified"
  { canon: "wireless", aliases: ["wireless", "wi-fi", "wifi", "wlan", "access point"], bankTerms: ["wi-fi", "ubiquiti", "wireless deployment"] },
  { canon: "wan", aliases: ["sd-wan", "wan ", "mpls"], bankTerms: ["sd-wan", "mpls", "vpn", "network architecture"], cap: "partial",
    note: "WAN evidence may be a site-to-site VPN rather than an MPLS/SD-WAN product: check which the posting means" },
  { canon: "dns/dhcp", aliases: ["dns", "dhcp"], bankTerms: ["dns", "dhcp"] },
  { canon: "network-general", aliases: ["tcp/ip", "network engineering", "network infrastructure", "enterprise network", "network architecture", "network design"], bankTerms: ["network architecture", "network infrastructure", "network design", "multi-vendor networking"] },
  { canon: "meraki", aliases: ["meraki"], bankTerms: ["meraki", "multi-vendor networking"], cap: "partial",
    note: "multi-vendor switching counts as nearest evidence only: confirm the bank names Meraki" },
  { canon: "vdi", aliases: ["vdi", "virtual desktop"], bankTerms: ["virtual desktop"] },
  { canon: "datacenter", aliases: ["data center", "datacenter", "colocation", "top-of-rack"], bankTerms: ["data center", "datacenter", "hyperconverged", "network design", "nvme"] },
  // Virtualization / storage
  { canon: "vmware", aliases: ["vmware", "vsphere", "esxi", "vcenter"], bankTerms: ["vmware", "virtualization"] },
  { canon: "proxmox", aliases: ["proxmox"], bankTerms: ["proxmox"] },
  { canon: "hyper-v", aliases: ["hyper-v", "hyperv"], bankTerms: ["hyper-v"] },
  { canon: "ceph", aliases: ["ceph"], bankTerms: ["ceph"] },
  { canon: "san/storage", aliases: ["san ", "storage area network", "nas ", "nvme", "iscsi"], bankTerms: ["ceph", "software-defined storage", "nvme", "iscsi"] },
  { canon: "nutanix", aliases: ["nutanix"], bankTerms: ["nutanix"] },
  { canon: "citrix", aliases: ["citrix"], bankTerms: ["citrix"] },
  { canon: "backup/dr", aliases: ["backup", "disaster recovery", "business continuity", "veeam"], bankTerms: ["veeam", "backup", "disaster recovery"] },
  // Microsoft stack
  { canon: "windows server", aliases: ["windows server", "windows"], bankTerms: ["windows server", "systems administration"] },
  { canon: "active directory", aliases: ["active directory", "group policy", "gpo"], bankTerms: ["active directory", "directory services"] },
  { canon: "entra/azure ad", aliases: ["entra", "azure ad", "azure active directory"], bankTerms: ["entra id"] },
  { canon: "m365/exchange", aliases: ["office 365", "microsoft 365", "m365", "exchange", "intune", "sharepoint"], bankTerms: ["m365", "exchange"], cap: "partial",
    note: "M365 covers several products (Exchange, Intune, SharePoint): check which one the posting means against the bank entry" },
  { canon: "powershell", aliases: ["powershell"], bankTerms: ["powershell"] },
  { canon: "c#", aliases: ["c#", ".net"], bankTerms: ["c#"] },
  { canon: "sql", aliases: ["sql"], bankTerms: ["sql", "databases"] },
  // Linux / cloud / automation
  { canon: "linux", aliases: ["linux", "ubuntu", "rhel", "red hat", "centos", "debian"], bankTerms: ["linux"] },
  { canon: "cloud (generic)", aliases: ["multi-cloud", "cloud environment", "cloud infrastructure", "cloud platform", "public cloud", "cloud networking"], bankTerms: ["multi-cloud", "amazon web services", "azure", "gcp"], cap: "partial",
    note: "generic cloud wording: read which provider and which services the bank entry covers" },
  // deniedBy: [bank entry ids] marks entries that name the term only to deny
  // it ("No AWS"): a mention, not evidence (scripts/check-lexicon).
  { canon: "aws", aliases: ["aws", "amazon web services", "ec2", "s3 "], bankTerms: [" aws", "(aws", "aws,", "amazon web services"], deniedBy: [] }, // not bare "aws": the lookup is substring-based ("laws"),
  { canon: "azure", aliases: ["azure", "aks"], bankTerms: ["azure", "aks"], cap: "partial",
    note: "Azure is many services: a hit stays partial until the entry is read against what the posting asks for" },
  { canon: "gcp", aliases: ["gcp", "google cloud"], bankTerms: ["gcp", "google cloud"] },
  { canon: "kubernetes", aliases: ["kubernetes", "k8s"], bankTerms: ["kubernetes"] },
  { canon: "docker", aliases: ["docker", "container"], bankTerms: ["docker"] },
  { canon: "terraform", aliases: ["terraform"], bankTerms: ["terraform"] },
  { canon: "ansible", aliases: ["ansible"], bankTerms: ["ansible"] },
  // Kept apart from Ansible so an Ansible bank entry never counts as Puppet/Chef/Salt evidence.
  { canon: "puppet/chef/salt", aliases: ["puppet", "chef", "saltstack"], bankTerms: ["puppet", "saltstack"] },
  { canon: "python", aliases: ["python"], bankTerms: ["python"] },
  { canon: "bash", aliases: ["bash", "shell scripting"], bankTerms: ["bash", "shell scripting"] },
  { canon: "monitoring", aliases: ["monitoring", "observability", "grafana", "prometheus", "zabbix", "prtg"], bankTerms: ["zabbix", "prtg", "grafana", "prometheus", "network monitoring"] },
  { canon: "802.1x/radius", aliases: ["802.1x", "radius", "nac "], bankTerms: ["802.1x"] },
  { canon: "voip", aliases: ["voip", "sip ", "telephony"], bankTerms: ["voip"], cap: "partial",
    note: "VoIP evidence may be vendor liaison rather than deployment: read the entry" },
  // Domain
  { canon: "healthcare/hipaa", aliases: ["hipaa", "healthcare", "clinical", "patient"], bankTerms: ["healthcare it", "hipaa", "patient data"] },
  { canon: "msp", aliases: ["msp", "managed service"], bankTerms: ["msp", "managed service", "escalation engineering", "client ownership"] },
];

// Responsibility phrases for requirements that name no technology.
export const RESPONSIBILITY = [
  { canon: "leadership", aliases: ["lead ", "leading", "mentor", "team of", "manage a team", "supervise", "leadership"], bankTerms: ["team leadership", "escalation", "mentoring", "project leadership", "technical authority"] },
  { canon: "troubleshooting", aliases: ["troubleshoot", "diagnos", "root cause", "incident"], bankTerms: ["troubleshooting", "escalation engineering", "incident management", "reliability"] },
  { canon: "documentation", aliases: ["document"], bankTerms: ["documentation", "process"] },
  { canon: "project delivery", aliases: ["project", "deadline", "milestones", "rollout", "deployment"], bankTerms: ["project leadership", "project planning", "site deployment", "migration planning"] },
  { canon: "communication", aliases: ["communicat", "collaborat", "cross-functional", "stakeholder"], bankTerms: ["client-facing communication", "requirements gathering", "expectation management", "client ownership"] },
  { canon: "vendor management", aliases: ["vendor"], bankTerms: ["vendor management"] },
  { canon: "support/training", aliases: ["end-user", "end user", "training", "customer support", "help desk", "service desk"], bankTerms: ["support", "training", "hardware troubleshooting"] },
  { canon: "migration", aliases: ["migrat"], bankTerms: ["migration planning", "migration"] },
  { canon: "capacity/scale", aliases: ["scalab", "capacity", "growth"], bankTerms: ["capacity/scalability design", "scalability"] },
  { canon: "on-call", aliases: ["on-call", "on call", "after hours"], bankTerms: ["escalation engineering"], cap: "partial", note: "escalation work is not the same as an on-call rotation — confirm with the user" },
  { canon: "security practice", aliases: ["security best practices", "harden", "vulnerabilit", "patch"], bankTerms: ["network security", "continuous improvement"], cap: "partial", note: "firewall or data-protection work is not vulnerability management — confirm" },
];

// ---------------------------------------------------------------------------
// ATS vocabulary (scripts/lib/ats.mjs). A different instrument from TECH above: TECH maps a posting
// keyword to *bank evidence* (inference allowed, capped). ATS_TERMS only
// answers "is this exact term on the page": the rubric layer of an ATS looks
// for the posting's own words, so each entry lists TRUE EQUIVALENT SPELLINGS
// of one term and nothing looser. Ubuntu is not a spelling of RHEL; they are
// separate terms in the same `family`, which is used only to tell the user what the
// nearest honest evidence is when a term is a gap. Whether the bank supports
// a term is never declared here: ats.mjs searches the bank text for the term.
//
//   [label, forms, family?]   forms are matched word-bounded and
//   case-insensitively, spaces and hyphens interchangeable, an optional
//   plural "s". A form starting with "re:" is a raw case-SENSITIVE regex,
//   for short names that are also English words (Go, Chef, SAN).
//   domain: "ai" marks AI/ML terms for the AI-domain flag.
const T = (label, forms, family = null, extra = {}) => ({ label, forms, family, ...extra });
export const ATS_TERMS = [
  // cloud
  T("AWS", ["aws", "amazon web services"], "hyperscaler"),
  T("EC2", ["ec2"], "hyperscaler"), T("S3", ["re:\\bS3\\b"], "object storage"),
  T("EKS", ["eks"], "kubernetes distro"), T("CloudFormation", ["cloudformation"], "iac"),
  T("Azure", ["azure", "microsoft azure"], "hyperscaler"),
  T("AKS", ["aks", "azure kubernetes service"], "kubernetes distro"),
  T("GCP", ["gcp", "google cloud platform", "google cloud"], "hyperscaler"),
  T("GKE", ["gke"], "kubernetes distro"),
  T("Cloud infrastructure", ["cloud infrastructure", "cloud platform", "public cloud", "cloud environment", "cloud native", "multi cloud", "cloud computing", "cloud services"]),
  // containers / orchestration
  T("Kubernetes", ["kubernetes", "k8s"], "container platform"), T("Docker", ["docker"], "container platform"),
  T("Containers", ["container", "containerization", "containerized"], "container platform"),
  T("Helm", ["re:\\bHelm\\b"]), T("Talos", ["re:\\bTalos\\b"], "kubernetes distro"), T("k3s", ["k3s"], "kubernetes distro"),
  T("OpenShift", ["openshift"], "kubernetes distro"), T("ArgoCD", ["argocd", "argo cd"], "gitops tool"),
  T("Flux", ["fluxcd", "re:\\bFlux\\b"], "gitops tool"), T("GitOps", ["gitops"]),
  T("Istio", ["istio"]), T("Service mesh", ["service mesh"]), T("Nomad", ["re:\\bNomad\\b"]),
  // IaC / config management
  T("Terraform", ["terraform"], "iac"), T("Pulumi", ["pulumi"], "iac"),
  T("Ansible", ["ansible"], "config management"), T("Puppet", ["re:\\bPuppet\\b"], "config management"),
  T("Chef", ["re:\\bChef\\b"], "config management"), T("SaltStack", ["saltstack", "salt stack"], "config management"),
  T("Infrastructure as code", ["infrastructure as code", "re:\\bIaC\\b"]),
  T("Configuration management", ["configuration management"], "config management"),
  T("Packer", ["re:\\bPacker\\b"]), T("Nix", ["nixos", "re:\\bNix\\b"]),
  // CI/CD
  T("CI/CD", ["ci/cd", "cicd", "ci cd", "continuous integration", "continuous delivery", "continuous deployment"]),
  T("Jenkins", ["jenkins"], "ci tool"), T("GitLab", ["gitlab ci", "gitlab"], "version control"),
  T("GitHub Actions", ["github actions"], "ci tool"), T("CircleCI", ["circleci"], "ci tool"),
  T("Buildkite", ["buildkite"], "ci tool"), T("Bazel", ["bazel"]),
  // not "git.example.com" (a hostname in a bank entry is not a statement about Git)
  T("Git", ["re:\\bGit\\b(?![.-]|\\s?(?:Lab|Hub|Ops))", "re:(?<![./-])\\bgit\\b(?![a-z.-])"], "version control"),
  // observability
  T("Prometheus", ["prometheus"], "monitoring tool"), T("Grafana", ["grafana"], "monitoring tool"),
  T("Datadog", ["datadog"], "monitoring tool"), T("Splunk", ["splunk"], "monitoring tool"),
  T("Elasticsearch", ["elasticsearch", "elastic search"]), T("ELK", ["re:\\bELK\\b", "elastic stack"], "monitoring tool"),
  T("Kibana", ["kibana"]), T("Logstash", ["logstash"]),
  T("OpenTelemetry", ["opentelemetry", "open telemetry", "re:\\bOTel\\b"]),
  T("Jaeger", ["jaeger"]), T("Loki", ["re:\\bLoki\\b"]), T("Zabbix", ["zabbix"], "monitoring tool"),
  T("PRTG", ["prtg"], "monitoring tool"), T("Nagios", ["nagios"], "monitoring tool"),
  T("New Relic", ["new relic"], "monitoring tool"), T("PagerDuty", ["pagerduty"]),
  T("Observability", ["observability"]), T("Monitoring", ["monitoring"]), T("Alerting", ["alerting"]),
  T("SLOs", ["re:\\bSL[OI]s?\\b", "service level objective", "service level indicator"]),
  // languages
  T("Python", ["python"], "language"),
  T("Go", ["golang",
    // "Go" as a name: list position, or a capital G in mid-sentence that is not the verb
    "re:(?<![A-Za-z])Go(?=\\s*[,/;)]|\\s+(?:or|and|programming|services?|developers?|code|experience|language|ecosystem|stack|codebase|backend)\\b)",
    "re:(?<=[,/(]\\s?|[a-z]\\s)Go(?![A-Za-z-])(?!\\s+(?:to|ahead|beyond|back|into|through|out|on|after|live|further|above|deep|big|get|from|where|with us|the)\\b)"], "language"),
  T("Rust", ["re:\\bRust\\b"], "language"), T("Java", ["re:\\bJava\\b(?!Script)"], "language"),
  T("JavaScript", ["javascript", "node.js", "nodejs"], "language"), T("TypeScript", ["typescript"], "language"),
  T("C++", ["c++"], "language"), T("C#", ["c#"], "language"), T(".NET", [".net"], "language"),
  T("Ruby", ["re:\\bRuby\\b"], "language"), T("Perl", ["re:\\bPerl\\b"], "language"), T("PHP", ["php"], "language"),
  T("Bash", ["bash", "shell scripting", "shell script"], "language"), T("PowerShell", ["powershell"], "language"),
  T("SQL", ["re:(?<![A-Za-z])SQL(?![A-Za-z])"]), T("Scripting", ["scripting", "scripting language"]),
  // data stores / queues
  T("PostgreSQL", ["postgresql", "postgres"], "database"), T("MySQL", ["mysql", "mariadb"], "database"),
  T("SQL Server", ["sql server", "mssql", "ms sql"], "database"), T("MongoDB", ["mongodb", "mongo"], "database"),
  T("Redis", ["redis"]), T("Kafka", ["kafka"]), T("RabbitMQ", ["rabbitmq"]), T("Cassandra", ["cassandra"], "database"),
  T("ClickHouse", ["clickhouse"], "database"), T("Snowflake", ["re:\\bSnowflake\\b"]), T("DynamoDB", ["dynamodb"], "database"),
  T("Databases", ["database", "relational database"]),
  // operating systems
  T("Linux", ["linux"], "linux"), T("Ubuntu", ["ubuntu"], "linux"),
  T("RHEL", ["rhel", "red hat enterprise linux", "red hat", "redhat"], "linux"),
  T("CentOS", ["centos", "rocky linux", "almalinux"], "linux"), T("Debian", ["debian"], "linux"),
  T("Unix", ["unix"], "linux"), T("Windows Server", ["windows server"]),
  // no "(?!Server)" guard: "Windows Server" on a resume does say Windows, and on the
  // posting side the longer spelling claims the phrase first (ats.mjs findTerms)
  T("Windows", ["re:\\bWindows\\b"]), T("macOS", ["macos", "mac os"]),
  // virtualization / storage / hardware
  T("VMware", ["vmware", "vsphere"], "hypervisor"), T("ESXi", ["esxi"], "hypervisor"), T("vCenter", ["vcenter"]),
  T("Proxmox", ["proxmox"], "hypervisor"), T("Hyper-V", ["hyper v", "hyperv"], "hypervisor"),
  T("KVM", ["re:\\bKVM\\b"], "hypervisor"), T("Nutanix", ["nutanix"], "hypervisor"), T("Citrix", ["citrix"]),
  T("OpenStack", ["openstack"]), T("Virtualization", ["virtualization", "virtualisation", "hypervisor", "virtual machine"]),
  T("Ceph", ["re:\\bCeph\\b"], "storage system"), T("SAN", ["re:\\bSAN\\b", "storage area network"], "storage system"),
  T("NAS", ["re:\\bNAS\\b"], "storage system"), T("iSCSI", ["iscsi"]), T("NFS", ["re:\\bNFS\\b"]),
  T("NVMe", ["nvme"]), T("ZFS", ["zfs"], "storage system"), T("Object storage", ["object storage"], "object storage"),
  T("Storage", ["re:\\b[Ss]torage\\b(?!\\s+area)"]), T("Bare metal", ["bare metal", "baremetal"]),
  T("Out-of-band management", ["idrac", "re:\\biLO\\b", "ipmi", "redfish", "re:\\bBMC\\b", "out of band"]),
  T("PXE", ["re:\\bPXE\\b"]), T("Firmware", ["firmware"]), T("Hardware", ["hardware"]),
  T("Data center", ["data center", "datacenter", "data centre", "colocation"]),
  T("GPU", ["re:\\bGPUs?\\b"]), T("NVIDIA", ["nvidia"]),
  T("InfiniBand / RDMA", ["infiniband", "rdma", "re:\\bRoCE\\b"]),
  T("HPC", ["re:\\bHPC\\b", "high performance computing"]), T("Slurm", ["slurm"]),
  // networking
  T("TCP/IP", ["tcp/ip", "tcp/udp", "re:\\bTCP\\b"]), T("HTTP", ["re:\\bHTTPS?\\b"]), T("DNS", ["re:\\bDNS\\b"]), T("DHCP", ["re:\\bDHCP\\b"]),
  T("BGP", ["re:\\bBGP\\b"], "routing protocol"), T("OSPF", ["re:\\bOSPF\\b"], "routing protocol"),
  T("EVPN / VXLAN", ["evpn", "vxlan"]), T("VLANs", ["vlan"]), T("VPN", ["re:\\bVPNs?\\b", "site to site"]),
  T("IPsec", ["ipsec"]), T("WireGuard", ["wireguard"]), T("SD-WAN", ["sd wan", "sdwan"]), T("MPLS", ["mpls"]),
  T("Firewalls", ["firewall"]), T("Load balancing", ["load balancer", "load balancing", "metallb"]),
  T("NGINX", ["nginx"]), T("HAProxy", ["haproxy"]), T("CDN", ["re:\\bCDNs?\\b"]),
  T("Cisco", ["cisco"], "network vendor"), T("Juniper", ["juniper", "junos"], "network vendor"),
  T("Arista", ["arista"], "network vendor"), T("Meraki", ["meraki"], "network vendor"),
  T("Aruba", ["re:\\bAruba\\b"], "network vendor"), T("Ubiquiti / UniFi", ["ubiquiti", "re:\\bUniFi\\b"], "network vendor"),
  T("Palo Alto", ["palo alto", "panorama"], "firewall vendor"), T("Fortinet", ["fortinet", "fortigate"], "firewall vendor"),
  T("SonicWall", ["sonicwall"], "firewall vendor"), T("pfSense", ["pfsense"], "firewall vendor"),
  T("Wireless", ["wireless", "wi fi", "wifi", "wlan"]), T("Switching", ["switching", "re:\\bswitches\\b", "layer 2"]),
  T("Routing", ["re:\\b[Rr]outing\\b", "re:\\brouters?\\b", "layer 3"]),
  T("Networking", ["networking", "network engineering", "network infrastructure", "network architecture", "network design"]),
  T("Network automation", ["network automation"]), T("SONiC", ["re:\\bSONiC\\b"]),
  T("802.1X / RADIUS", ["802.1x", "re:\\bRADIUS\\b", "re:\\bNAC\\b"]), T("IPv6", ["ipv6"]),
  T("TLS", ["re:\\bm?TLS\\b", "re:\\bSSL\\b"]), T("gRPC", ["grpc"]), T("REST APIs", ["rest api", "restful", "rest apis"]),
  T("VoIP", ["voip", "telephony", "re:\\bSIP\\b"]),
  // security / compliance / identity
  T("SOC 2", ["soc 2", "soc2", "soc ii"], "compliance"), T("HIPAA", ["hipaa"], "compliance"),
  T("PCI", ["pci dss", "re:\\bPCI\\b"], "compliance"), T("ISO 27001", ["iso 27001", "iso27001"], "compliance"),
  T("NIST", ["re:\\bNIST\\b"], "compliance"), T("FedRAMP", ["fedramp"], "compliance"),
  T("Compliance", ["compliance"]), T("SIEM", ["re:\\bSIEM\\b"]), T("EDR", ["re:\\b[EX]DR\\b", "crowdstrike", "sentinelone", "huntress"]),
  T("IAM", ["re:\\bIAM\\b", "identity and access management"]), T("SSO", ["re:\\bSSO\\b", "single sign on"]),
  T("SAML", ["saml"], "federation"), T("OIDC", ["oidc", "openid connect"], "federation"), T("OAuth", ["oauth"], "federation"),
  T("Okta", ["okta"]),
  T("Vault", ["hashicorp vault", "re:\\bVault\\b"]), T("Keycloak", ["keycloak"]), T("PKI", ["re:\\bPKI\\b"]),
  T("MFA", ["re:\\bMFA\\b", "multi factor authentication", "re:\\b2FA\\b"]), T("Zero trust", ["zero trust"]),
  T("Vulnerability management", ["vulnerability management", "vulnerability scanning", "patch management", "patching"]),
  T("Incident response", ["incident response"]), T("Security", ["re:\\b[Ss]ecurity\\b(?!\\s+clearance)"]),
  T("Encryption", ["encryption"]), T("Hardening", ["hardening"]),
  // Microsoft stack
  T("Active Directory", ["active directory"]), T("Group Policy", ["group policy", "re:\\bGPOs?\\b"]),
  T("Entra ID", ["entra id", "entra", "azure ad", "azure active directory"]),
  T("Microsoft 365", ["microsoft 365", "m365", "office 365", "o365"]), T("Exchange", ["re:\\bExchange\\b"]),
  T("Intune", ["intune"]), T("SharePoint", ["sharepoint"]),
  T("SCCM", ["sccm", "mecm", "re:\\bConfiguration Manager\\b"]), T("Azure DevOps", ["azure devops"], "ci tool"),
  // backup / DR
  T("Veeam", ["veeam"], "backup tool"), T("Backups", ["backup"]),
  T("Disaster recovery", ["disaster recovery", "re:\\bDR\\b"]), T("Business continuity", ["business continuity"]),
  // ITSM / MSP
  T("ITIL", ["re:\\bITIL\\b"]), T("ServiceNow", ["servicenow"]), T("Jira", ["jira"]),
  T("ConnectWise", ["connectwise"]), T("MSP", ["re:\\bMSPs?\\b", "managed service provider", "managed services"]),
  T("Help desk", ["help desk", "helpdesk", "service desk"]), T("End-user support", ["end user support", "desktop support", "technical support"]),
  // practices
  T("On-call", ["on call", "oncall"]), T("Incident management", ["incident management"]),
  T("Root cause analysis", ["root cause analysis", "root cause", "postmortem", "post mortem", "re:\\bRCAs?\\b"]),
  T("Capacity planning", ["capacity planning"]),
  T("High availability", ["high availability", "highly available", "re:\\bHA\\b"]),
  T("Automation", ["automation", "re:\\bautomat(?:e|es|ed|ing)\\b"]), T("Troubleshooting", ["troubleshooting", "troubleshoot"]),
  T("Documentation", ["documentation", "runbook"]), T("Mentoring", ["mentoring", "mentor", "mentorship"]),
  T("Vendor management", ["vendor management", "re:\\bvendors?\\b"]), T("Project management", ["project management"]),
  T("Change management", ["change management", "change control"]),
  T("SRE", ["re:\\bSREs?\\b", "site reliability"]), T("DevOps", ["devops"]),
  T("Distributed systems", ["distributed system"]), T("Microservices", ["microservice"]),
  T("Performance tuning", ["performance tuning", "performance optimization", "performance testing"]),
  T("Scalability", ["scalability", "scalable"]), T("Reliability", ["reliability"]),
  T("Agile", ["re:\\bAgile\\b", "scrum"]), T("Budgeting", ["budgeting", "re:\\bbudgets?\\b"]),
  T("Leadership", ["leadership", "team lead", "lead a team", "people management", "managing a team"]),
  T("Stakeholder communication", ["stakeholder"]), T("Migration", ["re:\\bmigrat(?:e|ed|ion|ions|ing)\\b"]),
  // streaming
  T("WebRTC", ["webrtc"]), T("RTMP", ["rtmp"]), T("Video streaming", ["video streaming", "live streaming", "streaming media"]),
  // AI/ML — domain: "ai" feeds the AI-domain flag
  T("Machine learning", ["machine learning", "re:\\bML\\b"], null, { domain: "ai" }),
  T("LLMs", ["re:\\bLLMs?\\b", "large language model"], null, { domain: "ai" }),
  T("Generative AI", ["generative ai", "genai", "gen ai"], null, { domain: "ai" }),
  T("RAG", ["re:\\bRAG\\b", "retrieval augmented"], null, { domain: "ai" }),
  T("MLOps", ["mlops", "ml platform", "ml infrastructure"], null, { domain: "ai" }),
  T("Model training", ["model training", "training workload", "fine tuning"], null, { domain: "ai" }),
  T("Inference", ["inference"], null, { domain: "ai" }),
  // "agentic" only: "AI agents" in a bank entry usually means developing WITH them, which is not building agentic systems
  T("Agentic AI", ["agentic"], null, { domain: "ai" }),
  T("PyTorch", ["pytorch"], null, { domain: "ai" }), T("TensorFlow", ["tensorflow"], null, { domain: "ai" }),
  T("CUDA", ["re:\\bCUDA\\b"], null, { domain: "ai" }),
  T("AI", ["re:\\bAI\\b(?!\\s?(?:/|-)?\\s?(?:agent|ML))", "artificial intelligence"], null, { domain: "ai" }),
];
