// WebCopilot: 轻量 Markdown 渲染器（无依赖，转义优先，XSS 安全）
// 块级：标题、围栏代码块（含流式未闭合）、引用（支持嵌套）、有序/无序/嵌套列表、
//       任务列表、表格（含列对齐）、分隔线、段落
// 行内：粗体、斜体、删除线、行内代码、链接、图片、裸 URL 自动链接
const marked = {
  escapeHtml: function(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  // 仅放行安全协议，防止 javascript: 等协议注入
  safeUrl: function(url) {
    const trimmed = String(url).trim();
    if (/^(https?:|mailto:|#|\/)/i.test(trimmed)) return trimmed;
    if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(trimmed)) return trimmed;
    return '#';
  },

  getIndent: function(line) {
    return line.match(/^ */)[0].length;
  },

  // 列表项标记：- / * / + / 1. / 1) 后跟空格
  matchMarker: function(stripped) {
    return stripped.match(/^([-*+][ ]+|\d{1,9}[.)][ ]+)/);
  },

  parse: function(text) {
    if (!text) return '';
    // 统一换行并把 Tab 按 4 空格展开，简化缩进处理
    const normalized = String(text)
      .replace(/\r\n?/g, '\n')
      .replace(/\t/g, '    ');
    const lines = normalized.split('\n');
    return this.parseBlocks(lines, 0, lines.length).html;
  },

  // ---- 块级解析：返回 { html, index } ----
  parseBlocks: function(lines, start, end) {
    let html = '';
    let i = start;
    let paragraph = [];

    const flushParagraph = () => {
      if (paragraph.length > 0) {
        // 段落内单换行按 <br> 处理（贴合 AI 回复习惯）
        html += '<p>' + paragraph.map(l => this.parseInline(l)).join('<br>') + '</p>';
        paragraph = [];
      }
    };

    while (i < end) {
      const line = lines[i];

      if (line.trim() === '') {
        flushParagraph();
        i++;
        continue;
      }

      const indent = this.getIndent(line);
      if (indent <= 3) {
        const stripped = line.slice(indent);

        // 围栏代码块（``` 或 ~~~）；流式输出中未闭合的也按代码块渲染
        const fence = stripped.match(/^(`{3,}|~{3,})(.*)$/);
        if (fence) {
          flushParagraph();
          const fenceChar = fence[1][0];
          const fenceLen = fence[1].length;
          const lang = fence[2].trim().split(/\s+/)[0] || '代码';
          const codeLines = [];
          i++;
          while (i < end) {
            const close = lines[i].match(/^[ ]{0,3}(`{3,}|~{3,})[ ]*$/);
            if (close && close[1][0] === fenceChar && close[1].length >= fenceLen) {
              i++;
              break;
            }
            codeLines.push(lines[i]);
            i++;
          }
          const code = this.escapeHtml(codeLines.join('\n'));
          html += '<div class="code-container"><div class="code-header"><span>' +
            this.escapeHtml(lang) +
            '</span></div><pre class="code-content"><code>' + code + '</code></pre></div>';
          continue;
        }

        // ATX 标题 # ~ ######
        const heading = stripped.match(/^(#{1,6})[ \t]+(.*?)(?:[ \t]+#{1,6})?[ \t]*$/);
        if (heading) {
          flushParagraph();
          const level = heading[1].length;
          html += '<h' + level + '>' + this.parseInline(heading[2]) + '</h' + level + '>';
          i++;
          continue;
        }

        // 水平分隔线
        if (/^(\*[ ]*){3,}$/.test(stripped) || /^(-[ ]*){3,}$/.test(stripped) || /^(_[ ]*){3,}$/.test(stripped)) {
          flushParagraph();
          html += '<hr>';
          i++;
          continue;
        }

        // 引用块（支持嵌套）
        if (stripped[0] === '>') {
          flushParagraph();
          const quoteLines = [];
          while (i < end && /^[ ]{0,3}>/.test(lines[i])) {
            quoteLines.push(lines[i].replace(/^[ ]{0,3}>[ ]?/, ''));
            i++;
          }
          html += '<blockquote>' + this.parseBlocks(quoteLines, 0, quoteLines.length).html + '</blockquote>';
          continue;
        }

        // 表格：当前行含 |，且下一行是分隔行
        if (stripped.includes('|') && i + 1 < end && this.isTableDelimiter(lines[i + 1])) {
          flushParagraph();
          const tableResult = this.parseTable(lines, i, end);
          html += tableResult.html;
          i = tableResult.index;
          continue;
        }

        // 列表项
        if (this.matchMarker(stripped)) {
          flushParagraph();
          const listResult = this.parseList(lines, i, end);
          html += listResult.html;
          i = listResult.index;
          continue;
        }
      }

      // 普通文本行并入段落
      paragraph.push(line.trim());
      i++;
    }

    flushParagraph();
    return { html: html, index: i };
  },

  // ---- 表格 ----
  isTableDelimiter: function(line) {
    const t = line.trim();
    if (!t.includes('|') || !t.includes('-')) return false;
    const cells = this.splitTableRow(t);
    return cells.length >= 1 && cells.every(c => /^:?-+:?$/.test(c));
  },

  splitTableRow: function(line) {
    let t = line.trim();
    if (t.startsWith('|')) t = t.slice(1);
    if (t.endsWith('|')) t = t.slice(0, -1);
    // 转义管道 \| 先用占位符保护
    t = t.split('\\|').join('\x00');
    return t.split('|').map(c => c.split('\x00').join('|').trim());
  },

  parseTable: function(lines, i, end) {
    const headerCells = this.splitTableRow(lines[i]);
    const aligns = this.splitTableRow(lines[i + 1]).map(c => {
      const left = c.startsWith(':');
      const right = c.endsWith(':');
      if (left && right) return 'center';
      if (right) return 'right';
      return 'left';
    });
    i += 2;

    const alignAttr = (idx) => {
      const a = aligns[idx];
      if (a === undefined || a === 'left') return '';
      return ' style="text-align: ' + a + ';"';
    };

    let html = '<div class="table-wrap"><table><thead><tr>';
    headerCells.forEach((cell, idx) => {
      html += '<th' + alignAttr(idx) + '>' + this.parseInline(cell) + '</th>';
    });
    html += '</tr></thead><tbody>';
    while (i < end) {
      const line = lines[i];
      if (line.trim() === '' || !line.includes('|')) break;
      const cells = this.splitTableRow(line);
      html += '<tr>';
      for (let idx = 0; idx < headerCells.length; idx++) {
        const cell = cells[idx] !== undefined ? cells[idx] : '';
        html += '<td' + alignAttr(idx) + '>' + this.parseInline(cell) + '</td>';
      }
      html += '</tr>';
      i++;
    }
    html += '</tbody></table></div>';
    return { html: html, index: i };
  },

  // ---- 列表（支持嵌套与任务列表）----
  parseList: function(lines, i, end) {
    const firstIndent = this.getIndent(lines[i]);
    const firstMatch = this.matchMarker(lines[i].slice(firstIndent));
    const ordered = /^\d/.test(firstMatch[1]);
    const startNum = ordered ? parseInt(firstMatch[1], 10) : 1;
    // 列表项内容的基准缩进 = 标记本身宽度
    const contentIndent = firstIndent + firstMatch[0].length;

    const items = [];
    let itemLines = null;
    const flushItem = () => {
      if (itemLines !== null) items.push(itemLines);
      itemLines = null;
    };

    while (i < end) {
      const line = lines[i];

      if (line.trim() === '') {
        // 空行：若下一非空行仍属于本列表（新项或项内容延续），空行并入项内容；否则结束列表
        let j = i + 1;
        while (j < end && lines[j].trim() === '') j++;
        if (j >= end) break;
        const nextIndent = this.getIndent(lines[j]);
        const nextIsItem = nextIndent < contentIndent && this.matchMarker(lines[j].slice(nextIndent));
        if (nextIsItem || nextIndent >= contentIndent) {
          if (itemLines !== null) itemLines.push('');
          i = j;
          continue;
        }
        break;
      }

      const indent = this.getIndent(line);
      const stripped = line.slice(indent);

      if (indent < contentIndent) {
        // 缩进不足以构成子内容 → 同级新项或延续行
        const m = this.matchMarker(stripped);
        if (m) {
          if ((/^\d/.test(m[1])) !== ordered) break; // 有序/无序混用：结束本列表
          flushItem();
          itemLines = [stripped.slice(m[0].length)];
          i++;
          continue;
        }
        if (itemLines !== null) {
          // lazy continuation：无空行分隔的文本并入当前项
          itemLines.push(stripped);
          i++;
          continue;
        }
        break;
      }

      // 项内容行（含更深缩进的子列表，交给递归解析）
      if (itemLines !== null) {
        itemLines.push(line.slice(contentIndent));
        i++;
        continue;
      }
      break;
    }
    flushItem();

    let html = ordered ? (startNum !== 1 ? '<ol start="' + startNum + '">' : '<ol>') : '<ul>';
    for (const rawLines of items) {
      const itemLines = rawLines.slice();
      let taskHtml = '';
      // 任务列表标记：[ ] 未完成 / [x] 已完成
      const taskMatch = (itemLines[0] || '').match(/^\[([ xX])\] +(.*)$/);
      if (taskMatch) {
        const checked = taskMatch[1] !== ' ';
        taskHtml = '<input type="checkbox" disabled' + (checked ? ' checked' : '') + '> ';
        itemLines[0] = taskMatch[2];
      }
      let inner = this.parseBlocks(itemLines, 0, itemLines.length).html;
      // 项内容以段落开头时去掉首段的 p 包装（CommonMark 紧凑列表风格）
      if (inner.startsWith('<p>')) {
        const closeIdx = inner.indexOf('</p>');
        if (closeIdx !== -1) {
          const lead = inner.slice(3, closeIdx);
          const rest = inner.slice(closeIdx + 4);
          inner = rest ? lead + rest : lead;
        }
      }
      const liClass = taskHtml ? ' class="task-list-item"' : '';
      html += '<li' + liClass + '>' + taskHtml + inner + '</li>';
    }
    html += ordered ? '</ol>' : '</ul>';
    return { html: html, index: i };
  },

  // ---- 行内解析（输入原文，内部先转义再应用规则）----
  parseInline: function(text) {
    let t = this.escapeHtml(text);

    // 受保护片段（行内代码/图片/链接的最终 HTML）用占位符暂存，避免被后续规则破坏
    const protectedHtml = [];
    const protect = (html) => {
      protectedHtml.push(html);
      return '\x00P' + (protectedHtml.length - 1) + '\x00';
    };

    // 1. 行内代码 `code`（含双反引号），内容不再解析
    t = t.replace(/(`+)([\s\S]*?)\1/g, (m, ticks, code) => {
      const cleaned = code.replace(/^ (.*) $/, '$1');
      return protect('<code>' + cleaned + '</code>');
    });

    // 2. 图片 ![alt](url)
    t = t.replace(/!\[([^\]]*)\]\(\s*([^)\s]+)(?:[ \t]+"[^"]*")?\s*\)/g, (m, alt, url) => {
      return protect('<img src="' + this.safeUrl(url) + '" alt="' + alt + '">');
    });

    // 3. 链接 [text](url)
    t = t.replace(/\[([^\]]*)\]\(\s*([^)\s]+)(?:[ \t]+"[^"]*")?\s*\)/g, (m, txt, url) => {
      return protect('<a href="' + this.safeUrl(url) + '" target="_blank" rel="noopener noreferrer">' + txt + '</a>');
    });

    // 4. 粗体、删除线、斜体
    t = t.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/__(?=\S)([\s\S]*?\S)__/g, '<strong>$1</strong>');
    t = t.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>');
    t = t.replace(/(?<![*\w])\*(?=\S)([^*\n]*?\S)\*(?!\*)/g, '<em>$1</em>');
    t = t.replace(/(?<![\w_])_(?=\S)([^_\n]*?\S)_(?![\w_])/g, '<em>$1</em>');

    // 5. 裸 URL 自动链接（markdown 语法链接已被占位符保护）
    t = t.replace(/(?<![\w("'=])(https?:\/\/[^\s<>()\[\]]+)/g, (m, url) => {
      // 行尾标点不进入链接
      const trailing = url.match(/[.,;:!?)]+$/);
      let core = url;
      let suffix = '';
      if (trailing) {
        core = url.slice(0, url.length - trailing[0].length);
        suffix = trailing[0];
      }
      return '<a href="' + core + '" target="_blank" rel="noopener noreferrer">' + core + '</a>' + suffix;
    });

    // 6. 还原受保护片段
    t = t.replace(/\x00P(\d+)\x00/g, (m, idx) => protectedHtml[+idx]);

    return t;
  }
};
