/** The kinds of communication that give tunnels their color. */
export const KINDS = ["web", "names", "mail", "files", "remote", "media", "ai", "home", "monitoring", "other"] as const;
export type Kind = (typeof KINDS)[number];

const list = (kind: Kind, names: string) => names.split(" ").map((n) => [n.toLowerCase(), kind] as const);
const PROTOCOLS = new Map<string, Kind>([
  ...list("names", "AVASTSecureDNS OpenDNS BJNP RX DRDA"),
  ...list("mail", "Hotmail LotusNotes"),
  ...list("files", "AFP Direct_Download_Link DirectConnect OpenFT AppleJuice FastTrack Stealthnet Usenet Pastebin GoogleDocs WhatsAppFiles Thunder Crossfire IPP Fuze HP_VIRTGRP TargusDataspeed RemoteScan"),
  ...list("remote", "CiscoVPN FortiClient HotspotShield TINC XDMCP Teredo Ayiya EAQ LISP DCE_RPC UBNTAC2 CAPWAP GTP GTP_C GTP_PRIME GTP_U"),
  ...list("media", "Activision AmongUs Armagetron CSGO CiscoSkinny Dofus FacebookVoip Fiesta Florensia GenshinImpact GoogleHangoutDuo Guildwars H323 HalfLife2 IAX IFLIX KakaoTalk_Voice Kontiki LastFM MGCP MPEG_TS MapleStory Megaco PPStream Pandora QQLive ShoutCast SignalVoip SkypeCall Skype_Teams SnapchatCall Sopcast Starcraft TVUplayer TeamSpeak TruPhone Tuenti VHUA Warcraft3 WhatsAppCall WorldOfKungFu WorldOfWarcraft Zattoo AppleSiri NOE EGP"),
  ...list("home", "DNP3 EthernetIP IEC60870 s7comm SOMEIP NestLogSink"),
  ...list("monitoring", "CHECKMK BGP OSPF VRRP CPHA OCSP DTLS SCTP Diameter"),
  ...list("web", "AccuWeather Aimini Alibaba Badoo Bloomberg CNN DataSaver GoogleClassroom GooglePlus IMO IRC Jabber KakaoTalk Likee OCS QQ Salesforce Sina(Weibo) SOAP Tumblr Viber Waze WeChat TooEarly"),
  ...list("other", "AMQP Cassandra Corba FIX FREE_64 Memcached Mining MongoDB MsSQL-TDS MySQL Nats Oracle PostgreSQL Redis SAP SMPP Z39.50 ZeroMQ Unknown"),
  ...list("names", "DNS MDNS LLMNR NetBIOS DHCP DHCPV6 DoH_DoT DNScrypt WSD SSDP LDAP Kerberos RADIUS Whois-DAS NAT-PMP"),
  ...list("mail", "SMTP SMTPS IMAP IMAPS POP3 POPS MAPI GMail Outlook ProtonMail"),
  ...list("files", "FTP_CONTROL FTP_DATA FTPS TFTP NFS SMBv1 SMBv23 SMB RSYNC iSCSI AFP BitTorrent Dropbox MS_OneDrive GoogleDrive AppleiCloud iCloudPrivateRelay UbuntuONE Syncthing S3 Git Github GitLab eDonkey Gnutella Ceph AmazonS3"),
  ...list("remote", "SSH RDP VNC Telnet TeamViewer AnyDesk RustDesk Citrix PCAnywhere WireGuard OpenVPN IPSec ISAKMP Tailscale L2TP PPTP GRE IP_in_IP Tor X11 VMware RSH pcAnywhere"),
  ...list("media", "YouTube YouTubeUpload Netflix NetFlix Spotify Twitch Hulu DisneyPlus Disneyplus AppleTVPlus AmazonVideo PlutoTV RTP RTCP RTSP RTMP HLS SIP Zoom Skype Teams GoogleMeet Webex STUN AirPlay Sonos IceCast SoundCloud Deezer Tidal AppleiTunes Vimeo TikTok Steam Xbox Playstation Nintendo Discord Roku Vevo Dazn"),
  ...list("ai", "OpenAI ChatGPT Claude Anthropic Ollama LlamaCpp HuggingFace Gemini Copilot"),
  ...list("home", "MQTT CoAP Alexa AmazonAlexa GoogleHome TPLINK_SHP TPLINK HomeAssistant Tuya Matter Modbus BACnet KNXnet_IP ESPHome Zigbee Nest Ring Wyze"),
  ...list("monitoring", "SNMP NetFlow sFlow IPFIX Syslog ntop NTP ICMP ICMPV6 IGMP Nagios NRPE Zabbix Prometheus Grafana Munin Graphite Collectd LLDP CDP"),
  ...list("web", "HTTP HTTP_Proxy HTTP_Connect HTTPS TLS QUIC HTTP2 HTTP3 WebSocket SPDY SOCKS AJP Google GoogleServices Amazon AmazonAWS Facebook Instagram Twitter X Reddit Wikipedia Microsoft Microsoft365 Apple ApplePush AppleStore Cloudflare CloudflareWarp WhatsApp Signal Telegram Slack Messenger Snapchat LinkedIn Pinterest eBay Bing Yahoo PlayStore GoogleMaps WindowsUpdate Azure GoogleCloud Ookla Crashlytics ADS_Analytic_Track"),
]);

const PORTS = new Map<number, Kind>([
  ...[53, 67, 68, 137, 138, 389, 546, 547, 636, 853, 1900, 3702, 5353, 5355].map((p) => [p, "names"] as const),
  ...[25, 110, 143, 465, 587, 993, 995, 4190].map((p) => [p, "mail"] as const),
  ...[20, 21, 69, 139, 445, 548, 873, 2049, 3260, 9418, 22000].map((p) => [p, "files"] as const),
  ...[22, 23, 500, 1194, 1701, 1723, 3389, 4500, 5900, 5938, 51820].map((p) => [p, "remote"] as const),
  ...[554, 1935, 3478, 5004, 5060, 5061, 7000, 8009, 32400].map((p) => [p, "media"] as const),
  ...[11434].map((p) => [p, "ai"] as const),
  ...[1883, 5540, 5683, 6053, 8123, 8883].map((p) => [p, "home"] as const),
  ...[123, 161, 162, 199, 514, 2055, 4739, 5666, 6343, 9100].map((p) => [p, "monitoring"] as const),
  ...[80, 443, 3000, 3128, 8000, 8080, 8443].map((p) => [p, "web"] as const),
]);

/** Protocols that say little about the purpose. For these, a telling port decides. */
const VAGUE = new Set(["unknown", "tls", "http", "tcp", "udp", "quic", "ssl"]);

/** "TLS.AmazonAWS" is how nDPI writes a protocol inside another. The first part is what it is, the second whose. */
export function kindOf(protocol: string, port: number | undefined, transport: string): Kind {
  const parts = protocol.toLowerCase().split(".");
  const vague = VAGUE.has(parts[0]!), own = parts.map((p) => PROTOCOLS.get(p));
  if (!vague && own[0]) return own[0];
  const byPort = port === undefined ? undefined : PORTS.get(port);
  if (byPort && byPort !== "web") return byPort;
  return own[1] ?? (parts[0] === "unknown" ? byPort : own[0] ?? byPort) ?? (transport === "icmp" ? "monitoring" : "other");
}

/** Lower than this, or in the list: a port that a service listens on. */
export const isServicePort = (port: number) => port < 1024 || PORTS.has(port);
export const isKnownProtocol = (protocol: string) => PROTOCOLS.has(protocol.toLowerCase());
