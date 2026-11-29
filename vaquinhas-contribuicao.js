const maxAmount = 1000000;
const maxItems = 1000;

function parseAmount(input) {
    const value = input.trim();
    if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(value)) {
        return Number(value.replaceAll('.', '').replace(',', '.'));
    }
    if (/^\d+([.,]\d{1,2})?$/.test(value)) return Number(value.replace(',', '.'));
    return NaN;
}

function formatPhone(value) {
    const digits = String(value || '').replace(/\D/g, '');
    const parts = /^(55)?(\d{2})(\d{4,5})(\d{4})$/.exec(digits);
    if (!parts) return String(value || '').trim();
    return (parts[1] ? '+55 ' : '') + '(' + parts[2] + ') ' + parts[3] + '-' + parts[4];
}

const remaining = item => Number(item.needed) - Number(item.pledged || 0);
const findItem = (camp, id) => (camp.itemsNeeded || []).find(item => String(item.id) === id);
const unitCents = camp => Math.round(Number(camp.quotaValue) * 100);

export function initContributionFlow({getCampaign, formatCurrency, save}) {
    const el = id => document.getElementById(id);
    const dialog = el('contribution-dialog');
    const identity = el('contrib-identity');
    const entry = el('contrib-entry');
    const review = el('contrib-review');
    const name = el('contrib-name');
    const itemSelect = el('c-item-select');
    const itemQty = el('c-item-qty');
    const quotaQty = el('c-quota-qty');
    const finish = el('contrib-finish');
    const back = el('contrib-back');
    const error = el('contrib-error');
    let displayedUnitCents = 0;
    let step = 0;
    const receipts = new Map();

    // Se a pessoa voltar do banco ou recarregar a aba, retoma o Pix já registrado.
    function savedSummary(id) {
        try { return sessionStorage.getItem('ipcvt-vaquinha-etapa3-' + id) || receipts.get(id); }
        catch { return receipts.get(id); }
    }

    function rememberSummary(id, summary) {
        const key = 'ipcvt-vaquinha-etapa3-' + id;
        if (summary) receipts.set(id, summary);
        else receipts.delete(id);
        try {
            if (summary) sessionStorage.setItem(key, summary);
            else sessionStorage.removeItem(key);
        } catch { /* A retomada continua disponível em memória. */ }
    }
    let saving = false;

    function reset() {
        step = 0;
        if (dialog.open) dialog.close();
        el('contrib-status').textContent = '';
    }

    function refresh() {
        const camp = getCampaign();
        if (!camp) return reset();
        const saved = savedSummary(String(camp.id));
        el('contrib-open-label').textContent = saved
            ? (camp.type === 'finance' ? 'Ver dados do Pix' : 'Ver minha doação') : 'Contribuir';
        let message = '';
        if (camp.type === 'item' && camp.mode === 'fixed' && !(camp.itemsNeeded || []).some(item => remaining(item) > 0)) {
            message = 'Todos os itens desta lista já foram atendidos.';
        } else if (camp.type === 'finance' && ['fixed', 'person'].includes(camp.mode) && !(unitCents(camp) > 0)) {
            message = 'Consulte a pessoa responsável para saber o valor desta vaquinha.';
        }
        el('contrib-open').disabled = saving || (!saved && Boolean(message));
        el('contrib-availability').textContent = saved ? '' : message;
    }

    function setItemLimit(camp) {
        const item = findItem(camp, itemSelect.value);
        itemQty.max = String(item ? Math.min(maxItems, remaining(item)) : maxItems);
    }

    function loadItems(camp) {
        const previous = itemSelect.value;
        const options = (camp.itemsNeeded || []).filter(item => remaining(item) > 0).map(item =>
            new Option(item.name + ' · faltam ' + remaining(item), String(item.id))
        );
        itemSelect.replaceChildren(...options);
        if (options.some(option => option.value === previous)) itemSelect.value = previous;
        setItemLimit(camp);
        el('contrib-next').disabled = !options.length;
    }

    function updateQuotaTotal() {
        const count = quotaQty.valueAsNumber;
        el('c-quota-minus').disabled = !(count > 1);
        el('c-quota-total').textContent = Number.isInteger(count) && count > 0
            ? 'Total de ' + formatCurrency(count * displayedUnitCents / 100) : '';
    }

    function showUnitPrice(camp) {
        displayedUnitCents = unitCents(camp);
        const price = formatCurrency(displayedUnitCents / 100);
        el('c-quota-price').textContent = 'Cada cota custa ' + price + '.';
        el('c-person-price').textContent = price;
        updateQuotaTotal();
    }

    function showStep(number, title) {
        step = number;
        identity.hidden = number !== 1;
        entry.hidden = number !== 2;
        review.hidden = number !== 3;
        error.textContent = '';
        el('contrib-step').textContent = 'Etapa ' + number + ' de 3';
        const heading = el('contrib-heading');
        heading.textContent = title;
        dialog.scrollTop = 0;
        if (dialog.open) (number === 1 ? name : heading).focus();
    }

    el('contrib-open').addEventListener('click', () => {
        const camp = getCampaign();
        if (!camp || saving || dialog.open) return;
        el('contrib-status').textContent = '';
        el('contrib-campaign').textContent = camp.title;
        const summary = savedSummary(String(camp.id));
        if (summary) {
            showReceipt(camp, summary);
        } else {
            identity.reset();
            entry.reset();
            showStep(1, 'Quem vai contribuir?');
        }
        dialog.showModal();
        (summary ? el('contrib-heading') : name).focus();
    });

    identity.addEventListener('submit', event => {
        event.preventDefault();
        const camp = getCampaign();
        if (!camp || step !== 1 || saving || !dialog.open) return;
        name.value = name.value.trim();
        if (!name.value || name.value.length > 120) {
            error.textContent = 'Informe seu nome com até 120 caracteres.';
            name.focus();
            return;
        }
        const mode = camp.type + '-' + (['fixed', 'person'].includes(camp.mode) ? camp.mode : 'open');
        el('contrib-next').disabled = false;
        el('contrib-next').textContent = camp.type === 'finance' ? 'Confirmar valor' : 'Confirmar item';
        entry.querySelectorAll('fieldset').forEach(group => {
            const active = group.dataset.modes.split(' ').includes(mode);
            group.disabled = !active;
            group.hidden = !active;
        });
        if (mode === 'item-fixed') loadItems(camp);
        else itemQty.max = String(maxItems);
        if (mode === 'finance-fixed' || mode === 'finance-person') showUnitPrice(camp);
        showStep(2, camp.type === 'finance' ? 'Valor da contribuição' : 'Sua doação');
    });

    quotaQty.addEventListener('input', updateQuotaTotal);
    el('c-quota-minus').addEventListener('click', () => { quotaQty.stepDown(); updateQuotaTotal(); });
    el('c-quota-plus').addEventListener('click', () => { quotaQty.stepUp(); updateQuotaTotal(); });
    itemSelect.addEventListener('change', () => setItemLimit(getCampaign()));
    el('contrib-cancel').addEventListener('click', () => dialog.close());
    back.addEventListener('click', () => {
        if (saving) dialog.close();
        else showStep(1, 'Quem vai contribuir?');
    });

    function reviewPayment(camp) {
        const key = String(camp.pixKey || '').trim();
        el('contrib-key').textContent = key || 'Peça a chave à pessoa responsável pela vaquinha.';
        el('contrib-holder').textContent = String(camp.pixName || '').trim() || 'Confirme o titular com a pessoa responsável.';
        el('contrib-bank-instruction').textContent = key
            ? 'Abra o app do seu banco e use esta chave.'
            : 'Combine os dados para o pagamento com a pessoa responsável.';
        el('contrib-copy').hidden = !key;
        el('contrib-copy').textContent = 'Copiar chave Pix';
        el('contrib-copy-status').textContent = '';
        el('contrib-contact-name').textContent = String(camp.receiptName || '').trim() || 'a pessoa responsável pela vaquinha';
        el('contrib-contact-phone').textContent = formatPhone(camp.receiptPhone);
    }

    function showReceipt(camp, summary) {
        const finance = camp.type === 'finance';
        el('contrib-review-total').textContent = summary;
        el('contrib-payment').hidden = !finance;
        el('contrib-item-instruction').hidden = finance;
        if (finance) reviewPayment(camp);
        showStep(3, finance ? 'Faça o Pix' : 'Sua entrega');
        review.querySelector('.contrib-review-body').scrollTop = 0;
    }

    entry.addEventListener('submit', async event => {
        event.preventDefault();
        const camp = getCampaign();
        if (!camp || saving || step !== 2 || !dialog.open) return;
        error.textContent = '';
        const data = {campaignId: String(camp.id), name: name.value.trim(), type: camp.type};
        const finance = camp.type === 'finance';
        let summary;
        if (finance) {
            const count = camp.mode === 'fixed' ? quotaQty.valueAsNumber : 1;
            const priced = camp.mode === 'fixed' || camp.mode === 'person';
            if (priced && unitCents(camp) !== displayedUnitCents) {
                showUnitPrice(camp);
                error.textContent = 'O valor desta vaquinha mudou. Confira o novo valor antes de continuar.';
                return;
            }
            data.amount = priced ? count * displayedUnitCents / 100 : parseAmount(el('c-amount').value);
            if (!Number.isInteger(count) || !Number.isFinite(data.amount) || data.amount <= 0 || data.amount > maxAmount) {
                error.textContent = 'Informe um valor entre R$ 0,01 e R$ 1.000.000,00.';
                return;
            }
            summary = camp.mode === 'fixed'
                ? count + (count === 1 ? ' cota de ' : ' cotas de ') + formatCurrency(unitCents(camp) / 100) + ' · ' : '';
            summary += 'Total de ' + formatCurrency(data.amount);
        } else {
            data.quantity = itemQty.valueAsNumber;
            if (!Number.isInteger(data.quantity) || data.quantity < 1 || data.quantity > maxItems) {
                error.textContent = 'Informe uma quantidade inteira entre 1 e 1.000.';
                return;
            }
            if (camp.mode === 'fixed') {
                const item = findItem(camp, itemSelect.value);
                if (!item || data.quantity > remaining(item)) {
                    loadItems(camp);
                    error.textContent = itemSelect.options.length
                        ? 'A lista foi atualizada. Confira o item e a quantidade disponível.'
                        : 'Todos os itens desta lista já foram atendidos.';
                    return;
                }
                data.itemId = String(item.id);
                data.itemName = item.name;
            } else {
                data.itemName = el('c-item-name').value.trim();
                if (!data.itemName) {
                    error.textContent = 'Informe o item que você vai levar.';
                    el('c-item-name').focus();
                    return;
                }
            }
            summary = data.quantity + ' × ' + data.itemName;
        }

        if (navigator.onLine === false) {
            error.textContent = 'Você está sem conexão. Quando a internet voltar, confirme novamente.';
            return;
        }

        const next = el('contrib-next');
        const label = next.textContent;
        saving = true;
        next.disabled = true;
        next.textContent = 'Confirmando…';
        back.textContent = 'Fechar';
        entry.setAttribute('aria-busy', 'true');
        entry.querySelectorAll('fieldset').forEach(group => { group.disabled = true; });
        refresh();
        try {
            await save(data);
            rememberSummary(data.campaignId, summary);
            if (dialog.open && String(getCampaign()?.id) === data.campaignId) showReceipt(camp, summary);
        } catch (cause) {
            console.error('Falha ao registrar contribuição:', cause);
            if (String(getCampaign()?.id) === data.campaignId) {
                const feedback = dialog.open ? error : el('contrib-status');
                feedback.textContent = 'Não foi possível confirmar sua contribuição. Confira a conexão e tente novamente.';
            }
        } finally {
            saving = false;
            next.disabled = false;
            next.textContent = label;
            back.textContent = 'Voltar';
            entry.removeAttribute('aria-busy');
            entry.querySelectorAll('fieldset').forEach(group => { group.disabled = group.hidden; });
            refresh();
        }
    });

    el('contrib-copy').addEventListener('click', async () => {
        const key = el('contrib-key');
        const feedback = el('contrib-copy-status');
        let copied = false;
        try {
            await navigator.clipboard.writeText(key.textContent);
            copied = true;
        } catch {
            const range = document.createRange();
            range.selectNodeContents(key);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            try { copied = document.execCommand('copy'); } catch { /* A chave continua selecionada. */ }
        }
        el('contrib-copy').textContent = copied ? 'Chave Pix copiada' : 'Copiar chave Pix';
        feedback.textContent = copied ? '' : 'A chave está selecionada. Use a opção Copiar do seu aparelho.';
    });

    finish.addEventListener('click', () => {
        const camp = getCampaign();
        if (!camp || step !== 3 || !dialog.open) return;
        rememberSummary(String(camp.id), '');
        step = 0;
        dialog.close();
        refresh();
        const status = el('contrib-status');
        status.textContent = 'Obrigado por contribuir!';
        status.focus();
    });

    return {refresh, reset};
}
