import Docker from "dockerode";

/**
 * Docker adapter — the ONLY module that talks to dockerode.
 *
 * It returns plain data types (ContainerInfo / strings) and imports NO MCP/SDK types, so the
 * core stays transport-agnostic and unit-testable. dockerode's default constructor
 * auto-detects the daemon socket (Linux /var/run/docker.sock, Windows named pipe).
 */

/** Compact, LLM-friendly view of a container. */
export interface ContainerInfo {
  /** Short (12-char) container id. */
  id: string;
  /** Container name without the leading slash. */
  name: string;
  /** Image reference. */
  image: string;
  /** Lifecycle state, e.g. "running" | "exited". */
  state: string;
  /** Human status line, e.g. "Up 3 hours". */
  status: string;
}

export class DockerAdapter {
  private readonly docker: Docker;

  constructor(docker?: Docker) {
    this.docker = docker ?? new Docker();
  }

  /** List containers — running only, or all (including stopped) when `all` is true. */
  async listContainers(all: boolean): Promise<ContainerInfo[]> {
    const raw = await this.docker.listContainers({ all });
    return raw.map(toContainerInfo);
  }

  /**
   * Resolve a container by id-prefix or exact name. Searches all containers (incl. stopped)
   * so a stopped container can still be targeted for logs. Returns null if nothing matches.
   */
  async find(idOrName: string): Promise<ContainerInfo | null> {
    const raw = await this.docker.listContainers({ all: true });
    const match = raw.find((c) => {
      const idMatch = c.Id.startsWith(idOrName);
      const nameMatch = c.Names.some((n) => stripSlash(n) === idOrName);
      return idMatch || nameMatch;
    });
    return match ? toContainerInfo(match) : null;
  }

  /**
   * Fetch the last `tail` lines of a container's logs as text.
   *
   * Non-TTY container logs are multiplexed: each chunk is prefixed by an 8-byte frame header
   * (stream type + 4-byte big-endian payload length). TTY containers emit raw bytes. We
   * inspect the container's Tty flag and demux accordingly. This framing concern is isolated
   * here so it can be adjusted without touching anything else.
   */
  async getLogs(id: string, tail: number): Promise<string> {
    const container = this.docker.getContainer(id);
    const info = await container.inspect();
    const tty = info.Config?.Tty ?? false;

    const buf = (await container.logs({
      stdout: true,
      stderr: true,
      tail,
      follow: false,
      timestamps: false,
    })) as unknown as Buffer;

    return tty ? buf.toString("utf8") : demuxDockerStream(buf);
  }

  /** Restart a container by id. Resolves when Docker has accepted the restart. */
  async restart(id: string): Promise<void> {
    await this.docker.getContainer(id).restart();
  }
}

/** Map a dockerode list entry to our compact ContainerInfo. */
function toContainerInfo(c: Docker.ContainerInfo): ContainerInfo {
  return {
    id: c.Id.slice(0, 12),
    name: c.Names.length > 0 ? stripSlash(c.Names[0]!) : "",
    image: c.Image,
    state: c.State,
    status: c.Status,
  };
}

function stripSlash(name: string): string {
  return name.startsWith("/") ? name.slice(1) : name;
}

/**
 * Strip Docker's 8-byte multiplexing frame headers from a non-TTY log buffer.
 *
 * Frame layout: [stream_type(1)][0,0,0][payload_len(4, big-endian)][payload...]
 * stdout and stderr frames are concatenated in arrival order — fine for display.
 */
function demuxDockerStream(buf: Buffer): string {
  const parts: Buffer[] = [];
  let offset = 0;
  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset + 4);
    const start = offset + 8;
    const end = start + len;
    parts.push(buf.subarray(start, end));
    offset = end;
  }
  return Buffer.concat(parts).toString("utf8");
}
