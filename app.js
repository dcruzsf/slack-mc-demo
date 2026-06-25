(function () {
  "use strict";

  /** @type {typeof window.DEMO_DATA} */
  const DATA = window.DEMO_DATA;
  if (!DATA) {
    console.error("DEMO_DATA missing");
    return;
  }

  const messagesEl = document.getElementById("messages");
  /** Contenedor con scroll del hilo */
  const messagesScrollEl = document.getElementById("messages-scroll");
  const inputEl = document.getElementById("composer-input");
  const sendBtn = document.getElementById("send-btn");
  const pdfModal = document.getElementById("pdf-modal");

  const state = {
    listShown: false,
    briefViewed: false,
    campaignCreated: false,
    campaignApproved: false,
    campaignActive: false,
    /** Alerta proactiva del bot al detectar bajo KPI en email */
    perfAlertShown: false,
    metricsShown: false,
    creativesShown: false,
    selectedCreativeId: null,
    v2Activated: false,
    emailMetricsShown: false,
    summaryShown: false,
    busy: false,
    lastAuthorKey: null,
    /** Caso seleccionado en la tabla (data-case-id), p. ej. CS-44118 */
    selectedCaseId: null,
    /** Simulación de tecleo en curso (evita solapamientos) */
    composerAnimating: false,
    /** Canal actual del Slack (sólo para UI) */
    activeChannel: "marketing-cloud",
  };

  const topbarTitleEl = document.getElementById("topbar-title");
  const channelNameEl = document.getElementById("channel-header-name");
  const channelTopicEl = document.getElementById("channel-header-topic");
  const sidebarChannelsEl = document.getElementById("sidebar-channels");

  function setActiveChannel(name, topic) {
    state.activeChannel = name;
    if (topbarTitleEl) topbarTitleEl.textContent = name;
    if (channelNameEl) channelNameEl.textContent = `#${name}`;
    if (channelTopicEl && topic) channelTopicEl.textContent = topic;
    if (sidebarChannelsEl) {
      sidebarChannelsEl
        .querySelectorAll("[data-channel]")
        .forEach((b) => {
          b.classList.toggle(
            "sidebar__link--active",
            b.getAttribute("data-channel") === name,
          );
        });
    }
  }

  function ensureCampaignChannelInSidebar() {
    if (!sidebarChannelsEl) return;
    const name = DATA.campaignChannelName;
    if (sidebarChannelsEl.querySelector(`[data-channel="${name}"]`)) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className =
      "sidebar__link sidebar__link--channel sidebar__link--campaign sidebar__link--new";
    btn.setAttribute("data-channel", name);
    btn.setAttribute("data-campaign-channel", "1");
    btn.textContent = name;
    sidebarChannelsEl.appendChild(btn);
  }

  function clearMessages() {
    messagesEl.innerHTML = "";
  }

  function renderDayDivider(label) {
    return `<div class="day-divider day-divider--inline" role="separator"><span>${escapeHtml(label)}</span></div>`;
  }

  function renderAgentsInChannelNotice() {
    const author = DATA.bot;
    return `
      <div class="agents-notice" role="status">
        <img class="agents-notice__avatar" src="${escapeHtml(author.avatar)}" alt="" width="18" height="18" />
        <span><strong class="agents-notice__name">${escapeHtml(author.name)}</strong> and <strong class="agents-notice__name">1 other agent</strong> are in this channel.</span>
      </div>
    `;
  }

  function renderChannelCreatedMessage(time) {
    const body = [
      `📣 *Canal de campaña creado:* #${DATA.campaignChannelName}`,
      "",
      "He invitado al equipo de campaña (revenue management, contenido, ops).",
      "Continuamos la conversación aquí para mantener el hilo limpio.",
    ].join("\n");
    return botShell(formatBotParagraphs(body), time);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function formatBotParagraphs(text) {
    const lines = text.split("\n");
    const out = [];
    let inList = false;
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith("* ") || trimmed.startsWith("- ")) {
        if (!inList) {
          out.push("<ul>");
          inList = true;
        }
        let item = escapeHtml(trimmed.replace(/^[*-]\s+/, ""));
        item = item.replace(/\*([^*]+)\*/g, "<strong>$1</strong>");
        out.push(`<li>${item}</li>`);
      } else {
        if (inList) {
          out.push("</ul>");
          inList = false;
        }
        if (trimmed === "") {
          out.push("<br />");
        } else {
          let html = escapeHtml(trimmed);
          html = html.replace(/\*([^*]+)\*/g, "<strong>$1</strong>");
          out.push(`<p>${html}</p>`);
        }
      }
    }
    if (inList) out.push("</ul>");
    return out.join("");
  }

  function getAuthor(key) {
    if (key === "bot") return DATA.bot;
    if (key === "teammate") return DATA.teammate;
    return DATA.user;
  }

  function scrollMessagesToBottom() {
    if (!messagesScrollEl) return;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        messagesScrollEl.scrollTop = messagesScrollEl.scrollHeight;
      });
    });
  }

  /**
   * Si el último mensaje no cabe entero en el viewport del hilo, alinea su parte
   * superior arriba (para que el lector vaya descubriendo el contenido bajando);
   * si cabe entero, scroll al final como hasta ahora.
   */
  function scrollToShowLastMessage() {
    if (!messagesScrollEl) return;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const last = messagesEl.lastElementChild;
        if (!last) {
          messagesScrollEl.scrollTop = messagesScrollEl.scrollHeight;
          return;
        }
        const wrapRect = messagesScrollEl.getBoundingClientRect();
        const lastRect = last.getBoundingClientRect();
        const fitsInViewport = lastRect.height <= wrapRect.height - 16;
        if (fitsInViewport) {
          messagesScrollEl.scrollTop = messagesScrollEl.scrollHeight;
          return;
        }
        // No cabe: dejar el inicio del mensaje arriba con un poco de padding.
        const offsetTop =
          lastRect.top - wrapRect.top + messagesScrollEl.scrollTop - 8;
        messagesScrollEl.scrollTop = Math.max(0, offsetTop);
      });
    });
  }

  function appendMessageHtml(html) {
    messagesEl.insertAdjacentHTML("beforeend", html);
    scrollToShowLastMessage();
  }

  /** Coloca un elemento concreto cerca del top del scroll del hilo. */
  function scrollElementToTop(el) {
    if (!messagesScrollEl || !el) return;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const wrapRect = messagesScrollEl.getBoundingClientRect();
        const elRect = el.getBoundingClientRect();
        const offsetTop =
          elRect.top - wrapRect.top + messagesScrollEl.scrollTop - 8;
        messagesScrollEl.scrollTop = Math.max(0, offsetTop);
      });
    });
  }

  function timeNow() {
    return new Date().toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
  }

  function highlightMentions(escapedText) {
    // Reemplaza @Marketing Goals Agent (case-insensitive) por una pill azul.
    return escapedText.replace(
      /@Marketing Goals Agent/gi,
      '<span class="mention">@Marketing Goals Agent</span>',
    );
  }

  function renderUserMessage(authorKey, text, time) {
    const author = getAuthor(authorKey);
    const nameCls = authorKey === "bot" ? "msg__name msg__name--agent" : "msg__name";
    const badge =
      authorKey === "bot"
        ? `<span class="msg__badge msg__badge--agent">${escapeHtml(author.subtitle || "APP")}</span>`
        : "";
    const body = `<p>${highlightMentions(escapeHtml(text))}</p>`;
    return `
      <article class="msg" data-author="${escapeHtml(authorKey)}">
        <img class="msg__avatar" src="${escapeHtml(author.avatar)}" alt="" width="38" height="38" />
        <div class="msg__meta">
          <span class="${nameCls}">${escapeHtml(author.name)}</span>
          ${badge}
          <span class="msg__time">${escapeHtml(time)}</span>
        </div>
        <div class="msg__body">${body}</div>
      </article>
    `;
  }

  function botShell(bodyHtml, time) {
    const author = DATA.bot;
    return `
      <article class="msg" data-author="bot">
        <img class="msg__avatar" src="${escapeHtml(author.avatar)}" alt="" width="38" height="38" />
        <div class="msg__meta">
          <span class="msg__name msg__name--agent">${escapeHtml(author.name)}</span>
          <span class="msg__badge msg__badge--agent">${escapeHtml(author.subtitle)}</span>
          <span class="msg__time">${escapeHtml(time)}</span>
        </div>
        <div class="msg__body">${bodyHtml}</div>
      </article>
    `;
  }

  function renderBotListMessage(time) {
    const rows = DATA.requests
      .map((r) => {
        const hi = r.hasBrief ? "tr--highlight" : "";
        const baseClass = ["tr--selectable", hi].filter(Boolean).join(" ");
        const chip = r.hasBrief
          ? `<div><button type="button" class="file-chip" data-open-brief="1" aria-label="Preview ${escapeHtml(r.briefFileName)}">
              <span class="file-chip__icon" aria-hidden="true">PDF</span>
              <span>${escapeHtml(r.briefFileName)}</span>
            </button></div>`
          : "—";
        return `<tr class="${baseClass}" data-case-id="${escapeHtml(r.id)}" tabindex="0" title="Seleccionar caso">
          <td>${escapeHtml(r.id)}</td>
          <td>${escapeHtml(r.title)}</td>
          <td>${escapeHtml(r.priority)}</td>
          <td>${escapeHtml(r.bu)}</td>
          <td>${escapeHtml(r.status)}</td>
          <td>${escapeHtml(r.submittedAt)}</td>
          <td>${chip}</td>
        </tr>`;
      })
      .join("");

    const intro = [
      "Aquí tienes las *solicitudes pendientes* sincronizadas desde Salesforce (últimas 24 h):",
      "",
      "Haz *clic en la fila* del caso que quieras usar (quedará resaltada). Luego abre el *PDF del brief* desde la columna Brief.",
    ].join("\n");

    const bodyHtml = `
      ${formatBotParagraphs(intro)}
      <span class="source-pill"><span class="source-pill__icon" aria-hidden="true"></span>Queried Salesforce (Service Cloud) Case objects</span>
      <div class="attachment">
        <div class="attachment__title">
          <span class="attachment__title-text">Casos abiertos · MC Ops</span>
          <span class="attachment__filter">Filter table…</span>
          <span class="attachment__filter-expand" aria-hidden="true">⤢</span>
        </div>
        <div class="attachment__sub">Vista: MC_Ops_Pending · ${DATA.requests.length} casos</div>
        <div class="attachment__table-wrap">
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Asunto</th>
                <th>Prioridad</th>
                <th>BU</th>
                <th>Estado</th>
                <th>Alta</th>
                <th>Brief</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;

    return botShell(bodyHtml, time);
  }

  function renderCampaignCreatedMessage(time) {
    const intro = `<p>Here's your draft campaign!</p>`;
    const summaryText = `Campaña de 14 días para impulsar el RevPAR en Hospitality · Premium EMEA mediante cross-sell de servicios premium (Spa y Restauración) y reactivación de socios del programa de fidelización con más de 5.000 puntos…`;

    const card = `
      <div class="campaign-card">
        <div class="campaign-card__head">
          <span class="campaign-card__icon" aria-hidden="true">
            <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="12" r="4.5" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/></svg>
          </span>
          <div class="campaign-card__title">${escapeHtml(DATA.campaignDisplayName)}</div>
          <span class="campaign-card__menu" aria-hidden="true">⋯</span>
        </div>
        <div class="campaign-card__section">
          <div class="campaign-card__label">Summary</div>
          <p class="campaign-card__summary">${escapeHtml(summaryText)}</p>
        </div>
        <dl class="campaign-card__rows">
          <div><dt>Duration</dt><dd>14 days</dd></div>
          <div><dt>Budget</dt><dd>120.000 €</dd></div>
          <div><dt>Goal</dt><dd>+8% RevPAR · cross-sell premium</dd></div>
          <div><dt>Audience</dt><dd>${escapeHtml(DATA.campaignAudienceSize)}</dd></div>
          <div><dt>Start Date</dt><dd><span class="campaign-card__date" aria-hidden="true">📅</span> 22/06/2026</dd></div>
          <div><dt>End Date</dt><dd><span class="campaign-card__date" aria-hidden="true">📅</span> 06/07/2026</dd></div>
          <div><dt>Channels</dt><dd>${escapeHtml(DATA.campaignChannels)}</dd></div>
          <div><dt>BU</dt><dd>${escapeHtml(DATA.campaignBusinessUnit)}</dd></div>
        </dl>
        <div class="campaign-card__actions" data-action-block="approve">
          <button type="button" class="btn-action btn-action--primary btn-action--block" data-action="approve">
            <svg class="btn-action__icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4 4L19 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
            Send for Approval
          </button>
          <a class="btn-action btn-action--ghost btn-action--block" rel="noopener noreferrer" target="_blank" href="${escapeHtml(DATA.campaignLink)}">
            View in Agentforce Marketing
          </a>
        </div>
      </div>
      <div class="campaign-card__share">
        <button type="button" class="btn-action btn-action--share" disabled>
          <svg class="btn-action__icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12 L19 5 L13 19 L11.2 13 L5 12 Z" fill="currentColor"/></svg>
          Share in Channel
        </button>
      </div>
    `;

    return botShell(intro + card, time);
  }

  function renderCampaignApprovedMessage(time) {
    const body = [
      "*Aprobación registrada* en Salesforce ✅",
      "",
      `- *Aprobador:* ${DATA.user.name}`,
      `- *Campaña:* ${DATA.campaignDisplayName} (${DATA.campaignInternalId})`,
      "- *Estado:* Aprobada · lista para activar",
    ].join("\n");
    const ask = `
      <div class="bot-actions" data-action-block="activate">
        <p class="bot-ask">¿Quieres *activarla ahora*? Arranco el envío en cuanto le des al botón.</p>
        <div class="action-row">
          <button type="button" class="btn-action btn-action--primary" data-action="activate">Activar campaña</button>
          <button type="button" class="btn-action btn-action--ghost" data-action="postpone" disabled>Posponer</button>
        </div>
      </div>
    `;
    return botShell(formatBotParagraphs(body) + ask, time);
  }

  function renderCampaignActivatedMessage(time) {
    const body = [
      "🚀 *Campaña activada.* Marketing Cloud está enviando.",
      "",
      `- *Email:* salida programada en oleadas (5 oleadas · 32k/oleada)`,
      `- *SMS:* envío iniciado · ventana 10:00–20:00 CET`,
      `- *WhatsApp:* primera oleada a las 18:00 CET (plantillas aprobadas)`,
      `- *Tracking:* Open / Click / Conversión activos en SFMC`,
    ].join("\n");
    const note = `<p class="bot-ask">Te avisaré si veo desviaciones. Pídeme *cómo va la campaña* cuando quieras un update.</p>`;
    return botShell(formatBotParagraphs(body) + note, time);
  }

  function renderBarChart(opts) {
    // Bar chart estilo Slackbot: ejes Y/X, barras agrupadas, leyenda inferior.
    const W = 720;
    const H = 320;
    const padL = 48;
    const padR = 24;
    const padT = 28;
    const padB = 70;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;
    const cats = opts.categories;
    const series = opts.series; // [{name, color, values:[]}]
    const max = opts.maxValue;
    const ticks = opts.ticks || 5;
    const groupW = innerW / cats.length;
    const barWidthFactor = 0.34;
    const barW = groupW * barWidthFactor;
    const groupGap = groupW * (1 - barWidthFactor * series.length) / 2;

    const ySteps = [];
    for (let i = 0; i <= ticks; i++) {
      const v = (max * i) / ticks;
      const y = padT + innerH - (v / max) * innerH;
      ySteps.push({ v, y });
    }

    const gridLines = ySteps
      .map(
        (t) =>
          `<line x1="${padL}" y1="${t.y}" x2="${W - padR}" y2="${t.y}" stroke="#e5e7eb" stroke-width="1" stroke-dasharray="${t.y === padT + innerH ? "0" : "3 3"}"/>`,
      )
      .join("");
    const yLabels = ySteps
      .map(
        (t) =>
          `<text x="${padL - 8}" y="${t.y + 4}" font-family="Lato, system-ui, sans-serif" font-size="11" fill="#6b7280" text-anchor="end">${formatTick(t.v, opts.tickFormat)}</text>`,
      )
      .join("");

    let bars = "";
    let xLabels = "";
    cats.forEach((cat, i) => {
      const groupX = padL + i * groupW;
      series.forEach((s, si) => {
        const v = s.values[i];
        const h = (v / max) * innerH;
        const x = groupX + groupGap + si * barW;
        const y = padT + innerH - h;
        bars += `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${barW.toFixed(2)}" height="${Math.max(h, 0).toFixed(2)}" fill="${escapeHtml(s.color)}" rx="1"/>`;
      });
      const cx = groupX + groupW / 2;
      xLabels += `<text x="${cx.toFixed(2)}" y="${padT + innerH + 22}" font-family="Lato, system-ui, sans-serif" font-size="12" fill="#374151" text-anchor="middle">${escapeHtml(cat)}</text>`;
    });

    const legendItems = series
      .map((s, i) => {
        const lx = padL + i * 140;
        return `
          <rect x="${lx}" y="${H - 22}" width="12" height="12" fill="${escapeHtml(s.color)}" rx="2"/>
          <text x="${lx + 18}" y="${H - 12}" font-family="Lato, system-ui, sans-serif" font-size="12" fill="#1f2937" font-weight="600">${escapeHtml(s.name)}</text>
        `;
      })
      .join("");

    return `
      <div class="bar-chart">
        <div class="bar-chart__title">${escapeHtml(opts.title)}</div>
        ${opts.subtitle ? `<div class="bar-chart__subtitle">${escapeHtml(opts.subtitle)}</div>` : ""}
        <svg class="bar-chart__svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(opts.title)}" xmlns="http://www.w3.org/2000/svg">
          ${gridLines}
          ${yLabels}
          <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + innerH}" stroke="#9ca3af" stroke-width="1"/>
          <line x1="${padL}" y1="${padT + innerH}" x2="${W - padR}" y2="${padT + innerH}" stroke="#9ca3af" stroke-width="1"/>
          ${bars}
          ${xLabels}
          ${legendItems}
        </svg>
      </div>
    `;
  }

  function formatTick(v, fmt) {
    if (fmt === "money") {
      if (v >= 1000) return `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}M€`;
      return `${Math.round(v)}K€`;
    }
    if (fmt === "intk") {
      if (v >= 1000) return `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k`;
      return `${Math.round(v)}`;
    }
    if (fmt === "int") return `${Math.round(v)}`;
    return `${v}`;
  }

  function renderPacingDashboard(p) {
    return `
      <div class="attachment attachment--pacing">
        <div class="attachment__title">
          <span class="attachment__title-text">${escapeHtml(p.title)}</span>
          <span class="attachment__filter-expand" aria-hidden="true">⤢</span>
        </div>
        <div class="attachment__sub">Fuente: Marketing Cloud Intelligence · proyección lineal</div>
        ${renderBarChart({
          title: p.chartTitle || "Pacing actual vs goal",
          subtitle: p.chartSubtitle || `${p.currentLabel} ${p.currentValue} · ${p.goalLabel} ${p.goalValue}`,
          categories: p.tiles.map((t) => t.label),
          series: [
            {
              name: "Actual",
              color: "#1ab1d9",
              values: p.tiles.map((t) => t.actual),
            },
            {
              name: "Goal",
              color: "#1f3a5f",
              values: p.tiles.map((t) => t.goalValue),
            },
          ],
          maxValue: Math.max(...p.tiles.flatMap((t) => [t.actual, t.goalValue])) * 1.15,
          tickFormat: p.tickFormat || "intk",
        })}
        <div class="pacing-note">${formatBotParagraphs(p.progressNote)}</div>
      </div>
    `;
  }

  function renderPerfAlertMessage(time) {
    const m = DATA.metricsSnapshot1;
    const offChannel = m.channels.find((c) => c.status === "below");
    const headline = `🚨 *Alerta de performance · día ${m.daysSinceLaunch}*\n\nDetecto un canal por *debajo del objetivo*: *${offChannel.name}* (${offChannel.kpi}).\nWhatsApp y SMS van *por encima* del KPI planificado, pero el email arrastra el resultado global.`;
    const ask = `
      <div class="bot-actions" data-action-block="open-detail">
        <p class="bot-ask">¿Quieres revisar el detalle por canal y decidir acción?</p>
        <div class="action-row">
          <button type="button" class="btn-action btn-action--primary" data-action="open-detail">Abrir detalle de la campaña</button>
          <button type="button" class="btn-action btn-action--ghost" data-action="snooze" disabled>Posponer 24 h</button>
        </div>
      </div>
    `;
    const bodyHtml = `
      ${formatBotParagraphs(headline)}
      ${renderPacingDashboard(m.pacing)}
      ${ask}
    `;
    return botShell(bodyHtml, time);
  }

  function renderMetricsMessage(time) {
    const m = DATA.metricsSnapshot1;
    const channelsHtml = m.channels
      .map((c) => {
        const cls = `kpi-card kpi-card--${c.status}`;
        return `
          <div class="${cls}">
            <div class="kpi-card__head">
              <span class="kpi-card__name">${escapeHtml(c.name)}</span>
              <span class="kpi-card__pill kpi-card__pill--${c.status}">${escapeHtml(c.statusLabel)}</span>
            </div>
            <div class="kpi-card__kpi">${escapeHtml(c.kpi)}</div>
            <div class="kpi-card__delta kpi-card__delta--${c.status}">${escapeHtml(c.delta)}</div>
          </div>
        `;
      })
      .join("");

    const bodyHtml = `
      ${formatBotParagraphs(
        `Detalle por canal · día ${m.daysSinceLaunch} desde la activación. Alcance: ${m.reach}.`,
      )}
      <span class="source-pill"><span class="source-pill__icon" aria-hidden="true"></span>Queried Marketing Cloud Intelligence · channel performance</span>
      <div class="attachment">
        <div class="attachment__title">
          <span class="attachment__title-text">Performance por canal · día ${m.daysSinceLaunch}</span>
          <span class="attachment__filter-expand" aria-hidden="true">⤢</span>
        </div>
        <div class="attachment__sub">vs goal del brief · 3 canales activos</div>
        <div class="kpi-grid">${channelsHtml}</div>
      </div>
      ${formatBotParagraphs(m.summary)}
    `;
    return botShell(bodyHtml, time);
  }

  function renderCreativePreview(c) {
    const p = c.preview;
    return `
      <div class="creative-preview">
        <div class="creative-preview__hero">
          <img class="creative-preview__img" src="${escapeHtml(p.hero)}" alt="${escapeHtml(p.heroAlt || "")}" loading="lazy" />
          <div class="creative-preview__shade" aria-hidden="true"></div>
          <div class="creative-preview__brand">PALONIA</div>
          <div class="creative-preview__chip">${escapeHtml(p.chip)}</div>
        </div>
        <div class="creative-preview__copy" style="background:${escapeHtml(p.bg)}">
          <div class="creative-preview__title">${escapeHtml(p.title)}</div>
          <div class="creative-preview__title2">${escapeHtml(p.title2)}</div>
          <div class="creative-preview__subtitle">${escapeHtml(p.subtitle)}</div>
          <div class="creative-preview__cta-row">
            <span class="creative-preview__cta" style="background:${escapeHtml(p.ctaBg)}">${escapeHtml(p.ctaText)}</span>
            <span class="creative-preview__dot"></span>
            <span class="creative-preview__dot"></span>
            <span class="creative-preview__dot"></span>
          </div>
        </div>
      </div>
    `;
  }


  function renderCreativesMessage(time) {
    const cardsHtml = DATA.creatives
      .map((c) => {
        return `
          <div class="creative-card" data-creative-id="${escapeHtml(c.id)}">
            ${renderCreativePreview(c)}
            <div class="creative-card__body">
              <div class="creative-card__head">
                <span class="creative-card__id">Opción ${escapeHtml(c.id)}</span>
                <span class="creative-card__name">${escapeHtml(c.name)}</span>
              </div>
              <div class="creative-card__headline">${escapeHtml(c.headline)}</div>
              <dl class="creative-card__list">
                <dt>Subject</dt><dd>${escapeHtml(c.subject)}</dd>
                <dt>Preheader</dt><dd>${escapeHtml(c.preheader)}</dd>
                <dt>Estilo</dt><dd>${formatBotParagraphs(c.style)}</dd>
                <dt>Ángulo</dt><dd>${formatBotParagraphs(c.angle)}</dd>
                <dt>Por qué</dt><dd>${formatBotParagraphs(c.why)}</dd>
              </dl>
              <button type="button" class="btn-action btn-action--primary creative-card__cta" data-action="select-creative" data-creative-id="${escapeHtml(c.id)}">Crear v2 con esta · ${escapeHtml(c.name)}</button>
            </div>
          </div>
        `;
      })
      .join("");

    const intro =
      "Aquí van *dos creatividades alternativas* para sustituir el email actual. Diseñadas para subir el open y el CTR sin tocar audiencia ni segmentación.";
    const cta = "Pulsa el botón de la opción que quieras usar y creo la v2 al momento.";

    const bodyHtml = `
      ${formatBotParagraphs(intro)}
      <span class="source-pill"><span class="source-pill__icon" aria-hidden="true"></span>Generated by Einstein Content · adaptado al brief</span>
      <div class="attachment">
        <div class="attachment__title">
          <span class="attachment__title-text">Sugerencias creativas · Email v2</span>
          <span class="attachment__filter-expand" aria-hidden="true">⤢</span>
        </div>
        <div class="attachment__sub">2 variantes · selecciona una para crear la v2</div>
        <div class="creative-grid">${cardsHtml}</div>
      </div>
      ${formatBotParagraphs(cta)}
    `;
    return botShell(bodyHtml, time);
  }

  function renderV2ActivatedMessage(time, creative) {
    const body = [
      `🚀 *Email v2 activado* con la opción *${creative.id} · ${creative.name}*.`,
      "",
      `- *Subject:* ${creative.subject}`,
      `- *Preheader:* ${creative.preheader}`,
      `- *Despliegue:* sustituye el creativo en las oleadas restantes (oleadas 3-5)`,
      `- *AB-flag:* segmento de control 5% mantenido para comparativa`,
      "- *Estado:* Live",
    ].join("\n");
    const note = `<p class="bot-ask">Pídeme *cómo va el nuevo email* en cuanto quieras ver resultados.</p>`;
    return botShell(formatBotParagraphs(body) + note, time);
  }

  function renderEmailMetricsMessage(time) {
    const m = DATA.emailMetricsSnapshot2;
    const rows = m.rows
      .map((r) => {
        const cls = `kpi-row kpi-row--${r.status}`;
        return `
          <tr class="${cls}">
            <td>${escapeHtml(r.name)}</td>
            <td>${escapeHtml(r.goal)}</td>
            <td><strong>${escapeHtml(r.actual)}</strong></td>
            <td class="kpi-row__delta kpi-row__delta--${r.status}">${escapeHtml(r.deltaGoal)}</td>
            <td class="kpi-row__delta kpi-row__delta--${r.status}">${escapeHtml(r.deltaPrev)}</td>
          </tr>
        `;
      })
      .join("");

    const intro = `Métricas de *${m.versionLabel}* — día ${m.daysSinceV2} desde la sustitución.`;
    const bodyHtml = `
      ${formatBotParagraphs(intro)}
      <span class="source-pill"><span class="source-pill__icon" aria-hidden="true"></span>Queried Marketing Cloud Intelligence · email engagement</span>
      <div class="attachment">
        <div class="attachment__title">
          <span class="attachment__title-text">Email v2 · KPIs</span>
          <span class="attachment__filter">Filter table…</span>
          <span class="attachment__filter-expand" aria-hidden="true">⤢</span>
        </div>
        <div class="attachment__sub">Ventana: últimas 96 h · cohort excluye control 5%</div>
        <div class="attachment__table-wrap">
          <table class="kpi-table">
            <thead>
              <tr>
                <th>KPI</th>
                <th>Goal</th>
                <th>Actual</th>
                <th>vs goal</th>
                <th>vs v1</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
      ${renderPacingDashboard(m.pacing)}
      ${formatBotParagraphs(m.summary)}
    `;
    return botShell(bodyHtml, time);
  }

  function renderFinalSummaryMessage(time) {
    const f = DATA.finalSummary;
    const tilesHtml = `
      <div class="summary-grid">
        <div class="summary-tile"><div class="summary-tile__label">Duración</div><div class="summary-tile__value">${f.durationDays} días</div></div>
        <div class="summary-tile"><div class="summary-tile__label">Alcance</div><div class="summary-tile__value">${escapeHtml(f.reach)}</div></div>
        <div class="summary-tile"><div class="summary-tile__label">Reservas</div><div class="summary-tile__value">${escapeHtml(f.bookings)}</div></div>
        <div class="summary-tile summary-tile--accent"><div class="summary-tile__label">Ingresos</div><div class="summary-tile__value">${escapeHtml(f.revenue)}</div></div>
        <div class="summary-tile summary-tile--accent"><div class="summary-tile__label">RevPAR</div><div class="summary-tile__value">${escapeHtml(f.revparDelta)}</div></div>
        <div class="summary-tile"><div class="summary-tile__label">NPS</div><div class="summary-tile__value">${escapeHtml(f.npsDelta)}</div></div>
      </div>
    `;
    const highlights = f.highlights.map((h) => `- ${h}`).join("\n");
    const bodyHtml = `
      ${formatBotParagraphs(`*Resumen final · ${DATA.campaignDisplayName}*`)}
      <span class="source-pill"><span class="source-pill__icon" aria-hidden="true"></span>Aggregated from Marketing Cloud Intelligence · 14 day window</span>
      <div class="attachment">
        <div class="attachment__title">
          <span class="attachment__title-text">Wrap-up de campaña</span>
          <span class="attachment__filter-expand" aria-hidden="true">⤢</span>
        </div>
        <div class="attachment__sub">Periodo: 14 días · BU: ${escapeHtml(DATA.campaignBusinessUnit)}</div>
        ${tilesHtml}
        <div class="summary-highlights">${formatBotParagraphs(highlights)}</div>
      </div>
      ${formatBotParagraphs("Cierro la campaña en *estado completado* y archivo el caso en Service Cloud. ¡Buen trabajo de equipo! 🎉")}
    `;
    return botShell(bodyHtml, time);
  }

  function renderAgentThinking(label) {
    const author = DATA.bot;
    const text = label || DATA.agentThinkingByPhase.default;
    return `
      <div class="agent-thinking" id="typing-indicator" data-author="bot">
        <img class="agent-thinking__avatar" src="${escapeHtml(author.avatar)}" alt="" width="20" height="20" />
        <span class="agent-thinking__name">${escapeHtml(author.name)}:</span>
        <span class="agent-thinking__text">${escapeHtml(text)}</span>
        <span class="agent-thinking__dots" aria-hidden="true"><i></i><i></i><i></i></span>
      </div>
    `;
  }

  function renderAssemblingCampaign() {
    const steps = DATA.campaignAssemblySteps || [];
    const stepsHtml = steps
      .map(
        (s, i) => `
          <li class="assembling__step" data-step-index="${i}">
            <span class="assembling__check" aria-hidden="true">
              <svg viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </span>
            <span class="assembling__label">${escapeHtml(s)}</span>
          </li>
        `,
      )
      .join("");
    const author = DATA.bot;
    return `
      <article class="msg msg--assembling" id="assembling-msg" data-author="bot">
        <img class="msg__avatar" src="${escapeHtml(author.avatar)}" alt="" width="38" height="38" />
        <div class="msg__meta">
          <span class="msg__name msg__name--agent">${escapeHtml(author.name)}</span>
          <span class="msg__badge msg__badge--agent">${escapeHtml(author.subtitle)}</span>
          <span class="msg__time">${escapeHtml(timeNow())}</span>
        </div>
        <div class="msg__body">
          <div class="assembling">
            <div class="assembling__header">
              <span class="assembling__sparkle" aria-hidden="true">✦</span>
              <span class="assembling__title">Assembling your campaign…</span>
              <span class="assembling__caret" aria-hidden="true">▾</span>
            </div>
            <ul class="assembling__steps">${stepsHtml}</ul>
          </div>
        </div>
      </article>
    `;
  }

  async function animateAssemblingCampaign(stepDelayMs) {
    const dly = stepDelayMs || 700;
    const root = document.getElementById("assembling-msg");
    if (!root) return;
    const steps = root.querySelectorAll(".assembling__step");
    for (let i = 0; i < steps.length; i++) {
      await delay(dly + Math.random() * 220);
      steps[i].classList.add("assembling__step--done");
    }
    await delay(380);
  }

  function removeAssemblingCampaign() {
    const el = document.getElementById("assembling-msg");
    if (el) el.remove();
  }

  function removeTyping() {
    const el = document.getElementById("typing-indicator");
    if (el) el.remove();
  }

  function delay(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function getNextScriptedUserPhrase() {
    const m = DATA.scriptedUserMessages;
    if (!m) return null;
    if (state.summaryShown) return null;
    if (!state.listShown) return m.pending;
    const bid = DATA.briefCaseId;
    const briefReady = state.briefViewed && state.selectedCaseId === bid;
    if (briefReady && !state.campaignCreated) return m.generate;
    // Aprobación y activación se hacen con botones, no por escrito.
    if (state.campaignCreated && !state.campaignApproved) return null;
    if (state.campaignApproved && !state.campaignActive) return null;
    // Tras activar, el bot dispara solo la alerta proactiva: no escribimos hasta que llegue.
    if (state.campaignActive && !state.perfAlertShown) return null;
    // Abrir el detalle también es por botón.
    if (state.perfAlertShown && !state.metricsShown) return null;
    if (state.metricsShown && !state.creativesShown) return m.creatives;
    // Selección de creatividad se hace con botón, no por escrito.
    if (state.creativesShown && !state.v2Activated) return null;
    if (state.v2Activated && !state.emailMetricsShown) return m.recheckEmail;
    if (state.emailMetricsShown && !state.summaryShown) return m.summary;
    return null;
  }

  function shouldIgnoreKeyForScriptedTyping(e) {
    if (e.repeat) return true;
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return true;
    // Solo la flecha derecha avanza el guion.
    if (e.key !== "ArrowRight") return true;
    return false;
  }

  /**
   * Teclea el texto en el compositor; el envío lo hace el usuario con Send.
   */
  async function simulateTypeInComposer(fullText) {
    if (state.composerAnimating || state.busy) return;
    const trimmed = fullText.trim();
    if (!trimmed) return;

    state.composerAnimating = true;
    sendBtn.disabled = true;
    inputEl.readOnly = true;
    inputEl.focus();
    inputEl.value = "";
    inputEl.style.height = "auto";
    inputEl.style.height = "44px";

    try {
      const base = 28;
      for (let i = 0; i < trimmed.length; i++) {
        if (state.busy) break;
        inputEl.value += trimmed[i];
        inputEl.dispatchEvent(new Event("input", { bubbles: true }));
        const ch = trimmed[i];
        const pause =
          ch === " "
            ? base + 40 + Math.random() * 35
            : ch === "." || ch === ","
              ? base + 50 + Math.random() * 70
              : base + Math.random() * 32;
        await delay(pause);
      }
    } finally {
      state.composerAnimating = false;
      inputEl.readOnly = false;
      sendBtn.disabled = false;
      inputEl.style.height = "auto";
      inputEl.style.height = `${Math.min(inputEl.scrollHeight, 160)}px`;
    }
  }

  function getNextScriptedAction() {
    // Devuelve la primera acción pendiente representada como botón en el último mensaje del bot.
    // Prioridad: aprobación > activación > alerta proactiva > abrir detalle > seleccionar creativa A.
    if (state.campaignCreated && !state.campaignApproved) return "approve";
    if (state.campaignApproved && !state.campaignActive) return "activate";
    // La alerta proactiva post-activación se dispara con flecha derecha (no es un botón en pantalla).
    if (state.campaignActive && !state.perfAlertShown) return "perf-alert";
    if (state.perfAlertShown && !state.metricsShown) return "open-detail";
    if (state.creativesShown && !state.v2Activated) return "select-creative-A";
    return null;
  }

  function clickNextScriptedAction() {
    const action = getNextScriptedAction();
    if (!action) return false;
    if (action === "perf-alert") {
      void runProactivePerfAlert();
      return true;
    }
    let btn;
    if (action === "select-creative-A") {
      btn = messagesEl.querySelector(
        '[data-action="select-creative"][data-creative-id="A"]:not(:disabled)',
      );
    } else {
      btn = messagesEl.querySelector(`[data-action="${action}"]:not(:disabled)`);
    }
    if (!btn) return false;
    btn.click();
    return true;
  }

  function bindScriptedTypingKeys() {
    document.addEventListener(
      "keydown",
      (e) => {
        if (shouldIgnoreKeyForScriptedTyping(e)) return;
        // La flecha derecha siempre debe avanzar la demo: cancelamos el comportamiento
        // por defecto del textarea (mover cursor) y cualquier otro listener.
        e.preventDefault();
        e.stopImmediatePropagation();
        if (state.busy || state.composerAnimating) return;
        // 1) Si hay texto ya tipeado en el compositor, la flecha lo envía (igual que Send).
        if (inputEl.value.trim()) {
          void handleUserSubmit(inputEl.value);
          return;
        }
        // 2) Si hay una acción de botón pendiente, pulsarla.
        if (clickNextScriptedAction()) return;
        // 3) Si no, teclear la siguiente frase del guion.
        const phrase = getNextScriptedUserPhrase();
        if (!phrase) return;
        void simulateTypeInComposer(phrase);
      },
      true,
    );
  }

  function syncCaseSelectionUI() {
    messagesEl.querySelectorAll("tr[data-case-id]").forEach((tr) => {
      const id = tr.getAttribute("data-case-id");
      tr.classList.toggle("is-selected", id === state.selectedCaseId);
    });
  }

  /** Ajusta solo el scroll del panel de mensajes (evita scrollIntoView en filas de tabla). */
  function scrollCaseRowIntoMessagesPane(tr) {
    if (!tr || !messagesScrollEl) return;
    const wrap = messagesScrollEl;
    const pad = 8;
    const trRect = tr.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    if (trRect.top < wrapRect.top + pad) {
      wrap.scrollTop += trRect.top - wrapRect.top - pad;
    } else if (trRect.bottom > wrapRect.bottom - pad) {
      wrap.scrollTop += trRect.bottom - wrapRect.bottom + pad;
    }
    wrap.scrollLeft = 0;
  }

  function selectCaseRow(caseId) {
    state.selectedCaseId = caseId;
    syncCaseSelectionUI();
    const tr = messagesEl.querySelector(`tr[data-case-id="${caseId}"]`);
    if (tr) scrollCaseRowIntoMessagesPane(tr);
  }

  function normalize(s) {
    return s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "");
  }

  function matchesAny(text, phrases) {
    const n = normalize(text);
    return phrases.some((p) => n.includes(normalize(p)));
  }

  function shouldShowPending(text) {
    return matchesAny(text, DATA.pendingKeywords);
  }

  function shouldGenerate(text) {
    return matchesAny(text, DATA.generateKeywords);
  }

  function shouldApprove(text) {
    return matchesAny(text, DATA.approveKeywords);
  }

  function shouldActivate(text) {
    return matchesAny(text, DATA.activateKeywords);
  }

  function shouldShowPerf(text) {
    return matchesAny(text, DATA.perfKeywords);
  }

  function shouldSuggestCreatives(text) {
    return matchesAny(text, DATA.creativeAskKeywords);
  }

  function shouldBuildV2(text) {
    return matchesAny(text, DATA.v2Keywords);
  }

  function shouldRecheckEmail(text) {
    return matchesAny(text, DATA.recheckEmailKeywords);
  }

  function shouldShowSummary(text) {
    return matchesAny(text, DATA.summaryKeywords);
  }

  /** Detecta selección "A" o "B" en el texto del usuario. */
  function detectCreativeSelection(text) {
    const n = normalize(text);
    const reA = /\b(opcion |opción |opt |la |con la |me quedo con la |elijo la |voy con la |creatividad )?a\b/;
    const reB = /\b(opcion |opción |opt |la |con la |me quedo con la |elijo la |voy con la |creatividad )?b\b/;
    if (/\baspiracional\b/.test(n)) return "A";
    if (/\burgencia\b/.test(n)) return "B";
    const aHit = reA.test(n);
    const bHit = reB.test(n);
    if (aHit && !bHit) return "A";
    if (bHit && !aHit) return "B";
    return null;
  }

  function pushUserVisible(authorKey, text) {
    const t = timeNow();
    appendMessageHtml(renderUserMessage(authorKey, text, t));
    state.lastAuthorKey = authorKey;
  }

  function openPdfModal() {
    pdfModal.hidden = false;
    document.body.style.overflow = "hidden";
    state.briefViewed = true;
    const closeBtn = pdfModal.querySelector(".modal__close");
    if (closeBtn) closeBtn.focus();
  }

  function closePdfModal() {
    pdfModal.hidden = true;
    document.body.style.overflow = "";
    if (messagesScrollEl) messagesScrollEl.scrollLeft = 0;
    window.scrollTo(0, 0);
    document.documentElement.scrollLeft = 0;
    document.body.scrollLeft = 0;
  }

  function thinkingLabelFor(phaseKey) {
    const map = DATA.agentThinkingByPhase || {};
    return map[phaseKey] || map.default || "Evaluating…";
  }

  async function withTyping(fn, opts) {
    const minThink = opts && opts.minThinkMs != null ? opts.minThinkMs : 520;
    const thinkExtra =
      opts && opts.maxThinkExtraMs != null ? opts.maxThinkExtraMs : 280;
    const keepTypingThroughFn = opts && opts.keepTypingThroughFn === true;
    const phaseKey = opts && opts.phase;
    const label = (opts && opts.label) || thinkingLabelFor(phaseKey);
    state.busy = true;
    sendBtn.disabled = true;
    appendMessageHtml(renderAgentThinking(label));
    await delay(minThink + Math.random() * thinkExtra);
    if (!keepTypingThroughFn) {
      removeTyping();
    }
    await Promise.resolve(fn());
    removeTyping();
    scrollToShowLastMessage();
    state.busy = false;
    sendBtn.disabled = false;
    inputEl.focus();
  }

  function disableActionBlock(blockKey) {
    const block = messagesEl.querySelector(
      `[data-action-block="${blockKey}"]`,
    );
    if (!block) return;
    block.classList.add("bot-actions--done");
    block.querySelectorAll("button").forEach((b) => (b.disabled = true));
  }

  function disableCreativeButtons(selectedId) {
    messagesEl.querySelectorAll('[data-action="select-creative"]').forEach((btn) => {
      btn.disabled = true;
      const id = btn.getAttribute("data-creative-id");
      const card = btn.closest(".creative-card");
      if (card) {
        card.classList.toggle("creative-card--selected", id === selectedId);
        card.classList.toggle("creative-card--dimmed", id !== selectedId);
      }
    });
  }

  async function runApproveFlow() {
    if (state.busy || state.campaignApproved) return;
    disableActionBlock("approve");
    pushUserVisible("user", "@Marketing Goals Agent apruebo la campaña");
    await withTyping(
      () => {
        appendMessageHtml(renderCampaignApprovedMessage(timeNow()));
        state.campaignApproved = true;
        state.lastAuthorKey = "bot";
      },
      { phase: "approve" },
    );
  }

  async function runActivateFlow() {
    if (state.busy || state.campaignActive) return;
    disableActionBlock("activate");
    pushUserVisible("user", "@Marketing Goals Agent sí, actívala");
    await withTyping(
      async () => {
        await delay(1100 + Math.random() * 900);
        removeTyping();
        appendMessageHtml(renderCampaignActivatedMessage(timeNow()));
        state.campaignActive = true;
        state.lastAuthorKey = "bot";
      },
      {
        phase: "activate",
        minThinkMs: 700,
        maxThinkExtraMs: 500,
        keepTypingThroughFn: true,
      },
    );
    // La alerta proactiva ya no se dispara automáticamente: la siguiente flecha derecha la lanza.
  }

  async function runProactivePerfAlert() {
    if (state.perfAlertShown || state.busy) return;
    appendMessageHtml(renderDayDivider("5 días después · alerta automática"));
    await withTyping(
      async () => {
        await delay(800 + Math.random() * 500);
        removeTyping();
        appendMessageHtml(renderPerfAlertMessage(timeNow()));
        state.perfAlertShown = true;
        state.lastAuthorKey = "bot";
      },
      {
        phase: "perfAlert",
        minThinkMs: 600,
        maxThinkExtraMs: 400,
        keepTypingThroughFn: true,
      },
    );
  }

  async function runOpenDetailFlow() {
    if (state.busy || state.metricsShown) return;
    disableActionBlock("open-detail");
    pushUserVisible(
      "user",
      "@Marketing Goals Agent abre el detalle de la campaña",
    );
    await withTyping(
      async () => {
        await delay(800 + Math.random() * 500);
        removeTyping();
        appendMessageHtml(renderMetricsMessage(timeNow()));
        state.metricsShown = true;
        state.lastAuthorKey = "bot";
      },
      {
        phase: "perfDetail",
        minThinkMs: 600,
        maxThinkExtraMs: 400,
        keepTypingThroughFn: true,
      },
    );
  }

  async function runV2Flow(creativeId) {
    if (state.busy || state.v2Activated) return;
    const creative = DATA.creatives.find((c) => c.id === creativeId);
    if (!creative) return;
    state.selectedCreativeId = creativeId;
    disableCreativeButtons(creativeId);
    pushUserVisible(
      "user",
      `@Marketing Goals Agent me quedo con la ${creative.id} · ${creative.name}. Crea la v2 y actívala.`,
    );
    await withTyping(
      async () => {
        await delay(1600 + Math.random() * 1200);
        removeTyping();
        appendMessageHtml(renderV2ActivatedMessage(timeNow(), creative));
        state.v2Activated = true;
        state.lastAuthorKey = "bot";
      },
      {
        phase: "v2",
        minThinkMs: 800,
        maxThinkExtraMs: 600,
        keepTypingThroughFn: true,
      },
    );
  }

  function onMessagesActionClick(e) {
    const btn = e.target && e.target.closest && e.target.closest("[data-action]");
    if (!btn || btn.disabled) return;
    if (!messagesEl.contains(btn)) return;
    const action = btn.getAttribute("data-action");
    if (action === "approve") {
      e.preventDefault();
      void runApproveFlow();
      return;
    }
    if (action === "activate") {
      e.preventDefault();
      void runActivateFlow();
      return;
    }
    if (action === "open-detail") {
      e.preventDefault();
      void runOpenDetailFlow();
      return;
    }
    if (action === "select-creative") {
      e.preventDefault();
      const id = btn.getAttribute("data-creative-id");
      if (id) void runV2Flow(id);
    }
  }

  async function handleUserSubmit(raw) {
    const text = raw.trim();
    if (!text || state.busy) return;
    if (state.composerAnimating) return;

    pushUserVisible("user", text);
    inputEl.value = "";

    // Fase 1: listado de pendientes
    if (!state.listShown && shouldShowPending(text)) {
      await withTyping(
        () => {
          appendMessageHtml(renderBotListMessage(timeNow()));
          state.listShown = true;
          state.lastAuthorKey = "bot";
        },
        { phase: "pending", minThinkMs: 2200, maxThinkExtraMs: 1300 },
      );
      return;
    }

    // Fase 2: generar campaña
    if (state.listShown && !state.campaignCreated && shouldGenerate(text)) {
      const bid = DATA.briefCaseId;
      if (!state.briefViewed) {
        await withTyping(() => {
          pushUserVisible(
            "bot",
            `Para continuar, selecciona el caso *${bid}* en la tabla y abre el adjunto *${DATA.briefFileName}* (vista previa).`,
          );
        });
        return;
      }
      if (!state.selectedCaseId) {
        await withTyping(() => {
          pushUserVisible(
            "bot",
            `Indica de qué caso partimos: haz *clic en la fila ${bid}* en la tabla (Summer Premium) y vuelve a pedir la generación.`,
          );
        });
        return;
      }
      if (state.selectedCaseId !== bid) {
        await withTyping(() => {
          pushUserVisible(
            "bot",
            `Ese caso no incluye el brief de campaña. Selecciona la fila *${bid} · ${DATA.campaignDisplayName}* y genera de nuevo.`,
          );
        });
        return;
      }
      // Mostramos el assembling list (mensaje persistente con checks animados) y
      // tras un breve delay creamos el canal de campaña.
      state.busy = true;
      sendBtn.disabled = true;
      try {
        appendMessageHtml(renderAssemblingCampaign());
        await animateAssemblingCampaign(720);
        removeAssemblingCampaign();
        ensureCampaignChannelInSidebar();
        appendMessageHtml(renderChannelCreatedMessage(timeNow()));
        state.campaignCreated = true;
        state.lastAuthorKey = "bot";
        await delay(900);
        setActiveChannel(
          DATA.campaignChannelName,
          `Hilo operativo · ${DATA.campaignDisplayName} · BU ${DATA.campaignBusinessUnit}`,
        );
        clearMessages();
        appendMessageHtml(renderCampaignCreatedMessage(timeNow()));
        const campaignCard = messagesEl.lastElementChild;
        appendMessageHtml(renderAgentsInChannelNotice());
        scrollElementToTop(campaignCard);
      } catch (err) {
        console.error("[demo] generate flow failed:", err);
      } finally {
        state.busy = false;
        sendBtn.disabled = false;
        inputEl.focus();
      }
      return;
    }

    // Fase 3: aprobación (también disponible vía botón)
    if (state.campaignCreated && !state.campaignApproved && shouldApprove(text)) {
      await runApproveFlow();
      return;
    }

    // Fase 4: activación (también disponible vía botón)
    if (state.campaignApproved && !state.campaignActive && shouldActivate(text)) {
      await runActivateFlow();
      return;
    }

    // Fase 5: detalle de la campaña (también disponible por botón en la alerta)
    if (state.perfAlertShown && !state.metricsShown && shouldShowPerf(text)) {
      await runOpenDetailFlow();
      return;
    }

    // Fase 6: sugerir creatividades
    if (state.metricsShown && !state.creativesShown && shouldSuggestCreatives(text)) {
      await withTyping(
        async () => {
          await delay(1400 + Math.random() * 900);
          removeTyping();
          appendMessageHtml(renderCreativesMessage(timeNow()));
          state.creativesShown = true;
          state.lastAuthorKey = "bot";
        },
        {
          phase: "creatives",
          minThinkMs: 800,
          maxThinkExtraMs: 600,
          keepTypingThroughFn: true,
        },
      );
      return;
    }

    // Fase 7: crear v2 + activar (la elección normal es por botón)
    if (state.creativesShown && !state.v2Activated && shouldBuildV2(text)) {
      const sel = detectCreativeSelection(text) || state.selectedCreativeId;
      if (!sel) {
        await withTyping(() => {
          pushUserVisible(
            "bot",
            "Pulsa el botón *Crear v2 con esta* en la opción que prefieras (A · Aspiracional o B · Urgencia).",
          );
        });
        return;
      }
      await runV2Flow(sel);
      return;
    }

    // Fase 8: nuevas métricas del email
    if (
      state.v2Activated &&
      !state.emailMetricsShown &&
      shouldRecheckEmail(text)
    ) {
      await withTyping(
        async () => {
          await delay(900 + Math.random() * 700);
          removeTyping();
          appendMessageHtml(renderEmailMetricsMessage(timeNow()));
          state.emailMetricsShown = true;
          state.lastAuthorKey = "bot";
        },
        {
          phase: "recheckEmail",
          minThinkMs: 700,
          maxThinkExtraMs: 500,
          keepTypingThroughFn: true,
        },
      );
      return;
    }

    // Fase 9: resumen final
    if (
      state.emailMetricsShown &&
      !state.summaryShown &&
      shouldShowSummary(text)
    ) {
      await withTyping(
        async () => {
          await delay(1200 + Math.random() * 900);
          removeTyping();
          appendMessageHtml(renderFinalSummaryMessage(timeNow()));
          state.summaryShown = true;
          state.lastAuthorKey = "bot";
        },
        {
          phase: "summary",
          minThinkMs: 800,
          maxThinkExtraMs: 600,
          keepTypingThroughFn: true,
        },
      );
      return;
    }

    // Fallbacks contextuales
    if (state.summaryShown) {
      await withTyping(() => {
        pushUserVisible(
          "bot",
          "La campaña ya está cerrada. Si quieres iniciar una nueva, dime *muéstrame las peticiones pendientes*.",
        );
      });
      return;
    }

    if (!state.listShown) {
      await withTyping(() => {
        pushUserVisible(
          "bot",
          "Puedo mostrar tus *peticiones pendientes* de Salesforce. Escribe, por ejemplo: *“muéstrame las peticiones pendientes”*.",
        );
      });
      return;
    }

    if (state.listShown && !state.campaignCreated) {
      await withTyping(() => {
        pushUserVisible(
          "bot",
          "Siguiente paso: *selecciona la fila del caso* con brief, abre el *PDF*, y después pide: *“genera una campaña en Marketing Cloud a partir de este brief”*.",
        );
      });
      return;
    }

    if (state.campaignCreated && !state.campaignApproved) {
      await withTyping(() => {
        pushUserVisible(
          "bot",
          "La campaña está en *borrador, pendiente de aprobación*. Pulsa el botón *Aprobar campaña* del mensaje anterior para registrar la aprobación en Salesforce.",
        );
      });
      return;
    }

    if (state.campaignApproved && !state.campaignActive) {
      await withTyping(() => {
        pushUserVisible(
          "bot",
          "Campaña *aprobada* y lista para activar. Pulsa el botón *Activar campaña* del mensaje anterior para arrancar el envío.",
        );
      });
      return;
    }

    if (state.campaignActive && !state.perfAlertShown) {
      await withTyping(() => {
        pushUserVisible(
          "bot",
          "La campaña está *en marcha*. Te aviso aquí en cuanto detecte cualquier desviación.",
        );
      });
      return;
    }

    if (state.perfAlertShown && !state.metricsShown) {
      await withTyping(() => {
        pushUserVisible(
          "bot",
          "Pulsa *Abrir detalle de la campaña* en mi alerta o pídeme *muéstrame el detalle*.",
        );
      });
      return;
    }

    if (state.metricsShown && !state.creativesShown) {
      await withTyping(() => {
        pushUserVisible(
          "bot",
          "El email es el canal flojo. Pídeme *sugiéreme alternativas creativas* y propongo dos variantes.",
        );
      });
      return;
    }

    if (state.creativesShown && !state.v2Activated) {
      await withTyping(() => {
        pushUserVisible(
          "bot",
          "Pulsa *Crear v2 con esta · Aspiracional* o *Crear v2 con esta · Urgencia* en la opción que prefieras.",
        );
      });
      return;
    }

    if (state.v2Activated && !state.emailMetricsShown) {
      await withTyping(() => {
        pushUserVisible(
          "bot",
          "El nuevo email está *live*. Pídeme *cómo va el nuevo email* para ver las métricas actualizadas.",
        );
      });
      return;
    }

    if (state.emailMetricsShown && !state.summaryShown) {
      await withTyping(() => {
        pushUserVisible(
          "bot",
          "Para cerrar, pídeme *un resumen final de la campaña*.",
        );
      });
    }
  }

  function initMessages() {
    for (const m of DATA.initialMessages) {
      const authorKey = m.authorKey || "user";
      appendMessageHtml(renderUserMessage(authorKey, m.text, m.time));
      state.lastAuthorKey = authorKey;
    }
  }

  function onMessagesClick(e) {
    const t = e.target;
    const actionBtn = t && t.closest && t.closest("[data-action]");
    if (actionBtn && messagesEl.contains(actionBtn)) {
      onMessagesActionClick(e);
      return;
    }
    const chip = t && t.closest && t.closest("[data-open-brief]");
    if (chip) {
      e.preventDefault();
      e.stopPropagation();
      const tr = chip.closest("tr[data-case-id]");
      const caseId = tr && tr.getAttribute("data-case-id");
      if (caseId) selectCaseRow(caseId);
      openPdfModal();
      return;
    }
    const row = t && t.closest && t.closest("tr[data-case-id]");
    if (row && messagesEl.contains(row)) {
      const caseId = row.getAttribute("data-case-id");
      if (caseId) selectCaseRow(caseId);
      return;
    }
  }

  function onMessagesKeydown(e) {
    if (e.key !== "Enter") return;
    const row = e.target && e.target.closest && e.target.closest("tr[data-case-id]");
    if (!row || !messagesEl.contains(row)) return;
    e.preventDefault();
    const caseId = row.getAttribute("data-case-id");
    if (caseId) selectCaseRow(caseId);
  }

  function bindComposer() {
    sendBtn.addEventListener("click", () => handleUserSubmit(inputEl.value));

    inputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleUserSubmit(inputEl.value);
      }
    });

    inputEl.addEventListener("input", () => {
      inputEl.style.height = "auto";
      inputEl.style.height = `${Math.min(inputEl.scrollHeight, 160)}px`;
    });
  }

  function bindModal() {
    pdfModal.addEventListener("click", (e) => {
      const el = e.target;
      if (el && el.closest && el.closest("[data-close-modal]")) {
        closePdfModal();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !pdfModal.hidden) {
        closePdfModal();
      }
    });
  }

  messagesEl.addEventListener("click", onMessagesClick);
  messagesEl.addEventListener("keydown", onMessagesKeydown);

  initMessages();
  bindComposer();
  bindModal();
  bindScriptedTypingKeys();
  inputEl.focus();
})();
