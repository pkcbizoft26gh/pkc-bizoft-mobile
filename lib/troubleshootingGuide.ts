// Troubleshooting guide for technicians (Guide tab). Content from PKC NetLink's two
// field checklists: "FTTH Network Troubleshooting System" and "FTTH Slow Wi-Fi Inspection".
// Guide only: nothing here is saved or reported.

export type Scope = 'one' | 'nap' | 'pon' | 'area' | 'all'
export type Symptom =
  | 'no_internet'
  | 'los'
  | 'slow'
  | 'wifi_no_internet'
  | 'intermittent'
  | 'pppoe'
  | 'hotspot'
  | 'latency'
  | 'dns'
  | 'no_ip'

export const SCOPES: { key: Scope; label: string; level: string; where: string }[] = [
  { key: 'one', label: 'One customer', level: 'P3 · Individual', where: 'Start at the device, Wi-Fi / LAN, ONU, drop, NAP port, then provisioning and account.' },
  { key: 'nap', label: 'Several in one NAP / LCP', level: 'P2 · Major', where: 'Find the shared NAP / LCP or splitter first.' },
  { key: 'pon', label: 'Several on one PON port', level: 'P2 · Major', where: 'Check the PON port, feeder, shared splitter and OLT alarms.' },
  { key: 'area', label: 'Many PON ports / area-wide', level: 'P1 · Critical', where: 'Check the OLT, feeder, power, service VLAN and MikroTik.' },
  { key: 'all', label: 'Whole network', level: 'P1 · Critical', where: 'Check upstream / transit, edge router, MikroTik and power first.' },
]

export const BOUNDARY = {
  one: 'Device → Wi-Fi / LAN → ONU → drop → NAP port → ONU provisioning / account / subscriber queue.',
  many: 'Find the common dependency: NAP / LCP, splitter, PON, OLT, service VLAN, MikroTik, upstream router or transit.',
}

export const PLAYBOOKS: { key: Symptom; label: string; icon: string; steps: string[]; note?: string }[] = [
  {
    key: 'no_internet', label: 'No internet at all', icon: 'close-circle-outline',
    steps: [
      'Establish scope: one customer, one NAP / LCP, one PON, or the whole network.',
      'Customer: power, PON / LOS light, Ethernet, IP address and gateway.',
      'OLT: ONU registration, optical levels, alarms, profile and VLAN mapping.',
      'MikroTik: PPPoE active session or Hotspot / DHCP lease, pool, profile, queue and route.',
      'Upstream: WAN route, next hop and transit reachability.',
      'Locate the first failed hop or the common shared component.',
    ],
  },
  {
    key: 'los', label: 'Red LOS / PON down', icon: 'alert-circle-outline',
    steps: [
      'Record the exact ONT LED and the OLT alarm / last-down reason.',
      'Check ONU registration and optical levels.',
      'Inspect the drop, connector, NAP port and shared distribution.',
      'Measure at the customer end, then progressively upstream.',
      'Use OTDR when the break / event location is needed; repair and retest.',
    ],
    note: 'Never look into a fiber connector or port. Treat every fiber as live.',
  },
  {
    key: 'slow', label: 'Slow internet / slow Wi-Fi', icon: 'speedometer-outline',
    steps: [
      'Wired speed test first (known-good laptop on the ONU LAN port, laptop Wi-Fi off); check the Ethernet link speed.',
      'Compare Wi-Fi near the router (1–2 m) and in the problem room, same device and same server.',
      'Wired FAST → focus on Wi-Fi: signal, interference, channel width, placement, client device, number of users.',
      'Wired SLOW → check link speed, test device, ONU, optical levels, PPPoE profile, queues, WAN use and upstream.',
      'Check optical stability and PON utilization.',
      'Verify the service profile, queue hierarchy and parent limits.',
      'Check router CPU, WAN utilization and upstream congestion.',
    ],
    note: 'Slow Wi-Fi is not automatically a fiber fault. Do not replace the ONU or blame the backbone until the wired test says so.',
  },
  {
    key: 'wifi_no_internet', label: 'Connected to Wi-Fi, no internet', icon: 'wifi-outline',
    steps: [
      'Check the client IP, subnet, gateway and DNS.',
      'Ping the local gateway; if it fails, investigate Wi-Fi / LAN / DHCP.',
      'Ping a public IP; if that works but DNS fails, investigate the resolver.',
      'If the public IP fails, trace through the service router and upstream.',
      'Check the Hotspot captive portal / login if applicable.',
    ],
  },
  {
    key: 'intermittent', label: 'Intermittent connection', icon: 'pulse-outline',
    steps: [
      'Record timestamps and how often it drops.',
      'Correlate LOS / dying gasp / deregistration with power events.',
      'Check optical trend, dirty connectors, bends, splices and the drop.',
      'Check Ethernet link flaps, the power adapter, overheating and Wi-Fi interference.',
      'Check PPPoE uptime, logs, upstream loss and route flaps.',
    ],
  },
  {
    key: 'pppoe', label: 'PPPoE authentication failure', icon: 'key-outline',
    steps: [
      'Check the username, secret status, service name and auth method.',
      'Check the PPPoE server is bound to the correct VLAN / interface.',
      'Check RADIUS if used: logs, reachability and configuration.',
      'Check session limits, duplicate sessions, profile and pool availability.',
      'Trace the VLAN / service-port path from the OLT to the PPPoE server.',
    ],
  },
  {
    key: 'hotspot', label: 'Hotspot login / portal failure', icon: 'globe-outline',
    steps: [
      'Check the DHCP lease, client IP, gateway and DNS.',
      'Check the Hotspot binding, active session, profile and user validity.',
      'Check DNS redirect, captive portal, walled garden and HTTPS limits.',
      'Check the RADIUS / voucher backend and expiry if used.',
      'Test another device and a clean browser session.',
    ],
  },
  {
    key: 'latency', label: 'High ping / packet loss / lag', icon: 'stats-chart-outline',
    steps: [
      'Repeat on Ethernet to rule out Wi-Fi.',
      'Measure the gateway, service router, upstream next hop and several public targets.',
      'Check queue saturation, bufferbloat, CPU, PON use and WAN congestion.',
      'Compare affected and unaffected subscribers on the same PON and router.',
      'Capture time-stamped evidence before any QoS / routing change.',
    ],
  },
  {
    key: 'dns', label: 'DNS / some websites fail', icon: 'search-outline',
    steps: [
      'Test the configured resolver and an approved alternate resolver.',
      'Compare direct IP reachability with name resolution.',
      'Check the resolver, forwarding, cache, firewall and upstream DNS.',
      'Check MTU / PMTUD and IPv4 vs IPv6 differences.',
    ],
  },
  {
    key: 'no_ip', label: 'No IP / limited connectivity', icon: 'git-network-outline',
    steps: [
      'Inspect the client IP, subnet, gateway and DHCP lease.',
      'Check the DHCP server / pool and VLAN reachability.',
      'For PPPoE, check session address assignment and pool exhaustion.',
      'Check duplicate IP, relay, tagging and the gateway interface.',
    ],
  },
]

export type Section = {
  key: string
  title: string
  icon: string
  intro?: string
  groups: { title?: string; items: string[]; mono?: boolean }[]
  table?: { head: string[]; rows: string[][] }
  note?: string
}

export const SECTIONS: Section[] = [
  {
    key: 'safety', title: 'Safety & change control', icon: 'shield-checkmark-outline',
    groups: [{ items: [
      'Never look into a fiber connector or port. Treat every fiber as potentially live.',
      'Use calibrated test equipment; inspect and clean connectors before mating.',
      'Do not reboot, reset, factory-default or disconnect shared equipment without authorization.',
      'Back up router / OLT configuration before changes; record original values and how to roll back.',
      'There is no universal RX pass/fail number: check the exact equipment class and optical budget.',
      'Never put customer passwords in notes or messages.',
    ] }],
    note: 'Isolate the fault boundary before replacing hardware or changing configuration. A complaint is a symptom, not a diagnosis.',
  },
  {
    key: 'premises', title: 'Customer premises · ONU / LAN / Wi-Fi', icon: 'home-outline',
    groups: [
      { title: 'Ask the customer', items: [
        'Slow on all devices or only one?',
        'Wi-Fi only, or wired LAN also affected?',
        'Constant, or only at certain hours?',
        'Slow browsing, buffering, gaming lag, or disconnections?',
        'How many devices are connected?',
        'Where in the house is the problem usually felt?',
      ] },
      { title: 'Devices', items: [
        'Test at least two phones or laptops; turn off mobile data while testing Wi-Fi.',
        'Check whether each device is on 2.4 GHz or 5 GHz.',
        'Check VPN, proxy, Private DNS and data-saver settings.',
        'Check background downloads and updates; compare results across devices.',
      ] },
      { title: 'ONU and cabling', items: [
        'Check the ONU power adapter, LEDs, ventilation, temperature and condition.',
        'Record PON / LOS state and ONU uptime; compare with OLT alarms.',
        'Inspect the drop cable for crushing, tight bends, water, tension or animal damage.',
        'Inspect the connector end-face and clean it with proper tools before reconnecting.',
        'Check the Ethernet cable, port LED, link speed and duplex.',
        'Confirm the ONT is in bridge or router mode and where PPPoE / DHCP ends.',
      ] },
      { title: 'Wi-Fi', items: [
        'Check router placement, obstructions and antenna direction.',
        'Check overheating and the number of connected clients.',
        'Check SSID, band, channel, channel width and interference.',
        'Check for unauthorized users and bandwidth controls.',
      ] },
    ],
    table: {
      head: ['Test', 'How', 'Points to'],
      rows: [
        ['Ethernet link', 'Check link rate / cable', 'LAN physical layer'],
        ['Gateway ping', 'Ping the default gateway', 'Local LAN / access path'],
        ['Public IP ping', 'Ping a known public IP', 'Routing past the gateway'],
        ['DNS lookup', 'Resolve a known domain', 'DNS resolver / path'],
        ['Wired speed', 'One test, capable NIC, same server', 'Speed without Wi-Fi'],
        ['Wi-Fi compare', 'Same device near / far', 'Coverage / interference'],
      ],
    },
    note: 'For plans above 100 Mbps, every port and NIC in the test must support the speed. A 100 Mbps link caps the result.',
  },
  {
    key: 'speedtest', title: 'Speed test procedure & reading results', icon: 'speedometer-outline',
    groups: [{ items: [
      'Wired: known-good laptop straight to the ONU LAN port, laptop Wi-Fi off.',
      'Wi-Fi nearby: about 1–2 m from the router, little obstruction.',
      'Wi-Fi at the problem spot: the room where the customer usually has slow service.',
      'Same device and same speed-test server; stop other downloads first.',
    ] }],
    table: {
      head: ['Wired', 'Wi-Fi near', 'Wi-Fi far', 'Look at'],
      rows: [
        ['Fast', 'Fast', 'Slow', 'Coverage / placement'],
        ['Fast', 'Slow', 'Slow', 'Wi-Fi settings / interference'],
        ['Slow', 'Slow', 'Slow', 'ISP path, ONU, profile, congestion'],
        ['Fast', 'Fast', 'Fast', 'Intermittent issue or one device'],
      ],
    },
    note: 'These are patterns, not proof. Confirm with repeat tests and network readings.',
  },
  {
    key: 'wifi', title: 'Wi-Fi settings guide', icon: 'wifi-outline',
    groups: [],
    table: {
      head: ['Setting', '2.4 GHz', '5 GHz'],
      rows: [
        ['Channel width', '20 MHz in crowded areas', '40 / 80 MHz if supported and clean'],
        ['Channel', '1, 6 or 11 (least crowded)', 'A clean supported channel'],
        ['Best for', 'Coverage / compatibility', 'Speed near the router'],
      ],
    },
    note: 'Do not force 80 MHz in every home: wider channels can mean more interference.',
  },
  {
    key: 'olt', title: 'OLT / ONU / optical', icon: 'radio-outline',
    groups: [
      { items: [
        'Confirm the OLT model, firmware, PON type, optical class and supported ONU type.',
        'Verify the ONU serial / LOID / password against the subscriber record.',
        'Confirm the ONU is registered on the expected PON port and is not unauthorized.',
        'Check online state, last down cause, LOS, dying gasp and deregistration history.',
        'Record ONU RX and OLT RX; compare with the class specs and the optical budget.',
        'Check for both low receive power and optical overload, and stability over time.',
        'Verify line profile, DBA, T-CONT, GEM port, service-port, VLAN and bandwidth policy.',
        'Check PON utilization, ONU count, alarms and FEC / BIP counters.',
        'Compare other ONUs on the same PON: isolated or shared fault?',
      ] },
    ],
    note: 'VSOL, Huawei, FiberHome and other OLTs differ. Never copy CLI commands across vendors.',
  },
  {
    key: 'fiber', title: 'Fiber plant · ODF / LCP / NAP / drop', icon: 'git-branch-outline',
    groups: [{ items: [
      'Verify the route and core assignment against the as-built records.',
      'Trace ODF → feeder core → splice tray → splitter → LCP / NAP → customer port.',
      'Inspect enclosure seals, water, glands, bend radius, strain relief and slack.',
      'Confirm APC / UPC match; never mate incompatible connectors.',
      'Check splitter ratio, cascade, port labels and insertion loss.',
      'Inspect splice protection, tray routing, bends and suspected bad splices.',
      'Measure at demarcation points to find the lossy segment.',
      'VFL only for continuity / bends; never look at the output.',
      'OTDR with launch / receive fibers for event and distance analysis.',
      'Check whether others on the same splitter / NAP / feeder are affected.',
    ] }],
    table: {
      head: ['Splitter', 'Ideal loss', 'Note'],
      rows: [
        ['1:2', '3.01 dB', 'Real loss is higher'],
        ['1:4', '6.02 dB', 'Use datasheet loss'],
        ['1:8', '9.03 dB', 'Add cascade + connector loss'],
        ['1:16', '12.04 dB', 'Check splitter spec and margin'],
        ['1:32', '15.05 dB', 'Check optical class and reach'],
      ],
    },
  },
  {
    key: 'mikrotik', title: 'MikroTik · PPPoE / Hotspot / VLAN', icon: 'server-outline',
    intro: 'Read-only checks first. Adapt the commands to the real interfaces and usernames.',
    groups: [
      { title: 'Checklist', items: [
        'PPPoE / Hotspot is bound to the intended VLAN / interface.',
        'Account status, credentials, profile, pool, IP assignment and session count.',
        'Correct speed profile / rate limit for the subscriber.',
        'RADIUS reachability and response, if used.',
        'NAT / firewall forward path and return routing.',
        'VLAN tagging, bridge membership and MTU / MRU end to end.',
        'Queue hierarchy, parent limits, packet marks, drops and rate limits.',
        'CPU, memory, connection tracking, interface errors and saturation.',
        'Hotspot DHCP, DNS redirect, walled garden, portal and vouchers.',
        'Compare affected and unaffected subscribers on the same router / VLAN.',
      ] },
      { title: 'PPPoE', mono: true, items: ['/ppp active print detail', '/ppp secret print detail where name="CUSTOMER_USERNAME"', '/ppp profile print detail'] },
      { title: 'Interfaces / VLAN', mono: true, items: ['/interface print stats', '/interface vlan print detail', '/interface bridge port print', '/interface monitor-traffic ether1'] },
      { title: 'Queues / resources', mono: true, items: ['/queue simple print stats', '/queue tree print stats', '/system resource print'] },
      { title: 'Routing / DNS', mono: true, items: ['/ip route print detail', '/ip dns print', '/ping 1.1.1.1 count=20', '/tool traceroute 1.1.1.1'] },
      { title: 'Hotspot', mono: true, items: ['/ip hotspot active print detail', '/ip hotspot host print detail', '/ip dhcp-server lease print'] },
    ],
    note: 'Never run reset, remove, disable, flush or mass-disconnect commands without approval, a backup and a rollback plan.',
  },
  {
    key: 'upstream', title: 'Upstream / WAN', icon: 'cloud-outline',
    groups: [
      { items: [
        'Provider status, maintenance notices and handoff interface state.',
        'WAN link speed / duplex, errors and optical / copper handoff.',
        'WAN IP, gateway, VLAN handoff, default route and failover state.',
        'Packet loss, latency, jitter and route changes to several destinations.',
        'WAN throughput vs purchased capacity; CPU, NAT, queues and drops.',
        'Escalate with timestamps, traceroute and interface counters.',
      ] },
      { title: 'Test in this order', items: [
        'Ping the directly connected next hop.',
        'Ping the provider test endpoint.',
        'Ping several public IPs.',
        'Traceroute and compare path changes.',
        'Controlled throughput test without saturating production.',
        'Compare primary and backup WAN paths where authorized.',
      ] },
    ],
    note: 'One failed ping does not prove an outage: ICMP may be filtered.',
  },
  {
    key: 'closure', title: 'Before you leave', icon: 'checkmark-done-outline',
    groups: [{ items: [
      'Root cause (or what is still unknown) is noted.',
      'Service restored and verified with a wired / Wi-Fi / app test.',
      'Optical / OLT / router alarms checked after the repair.',
      'Customer told the result and any limits.',
      'Port assignment / as-built updated if the plant changed.',
      'Evidence ready for escalation if not resolved.',
    ] }],
  },
]
