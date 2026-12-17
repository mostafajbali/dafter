// MOJITAL Dafter — Modular Editor Fields Controller (Explicit Mode Variants, Vanilla JS)
// Replaces nested boolean flag proliferation in updateFields() with focused mode helpers.

(function initDafterEditorFields(globalScope) {
  function setDisabled(elements, disabled) {
    for (const el of elements) {
      if (el) el.disabled = disabled;
    }
  }

  function applyModeVisibility({ byId, form, fields }, mode) {
    const isSale = mode === 'sale';
    const isStock = mode === 'stock';
    const isSubscription = isSale || isStock;

    byId('saleFields').hidden = !isSubscription;
    byId('identityFields').hidden = !isSubscription;
    byId('customerPhoneField').hidden = !isSale;
    byId('saleDateField').hidden = !isSale;
    byId('paymentFields').hidden = !isSale;
    byId('salePriceField').hidden = !isSale;
    byId('timeField').hidden = !isSubscription;
    byId('taskFields').hidden = isSubscription;

    for (const field of form.querySelectorAll('#saleFields input, #saleFields select, #saleFields textarea, #identityFields input, #identityFields select')) {
      const saleOnly = Boolean(field.closest('#customerPhoneField, #saleDateField, #salePriceField, #paymentFields'));
      field.disabled = !isSubscription || (!isSale && saleOnly);
    }

    fields.time.disabled = !isSubscription;
    fields.whatsapp.required = isSale;
    fields.saleDate.required = isSale;
    fields.title.required = !isSubscription;
    fields.state.disabled = isSubscription;

    return { isSale, isStock, isSubscription };
  }

  function applyPlanVariant({ byId, fields }, isSubscription) {
    const isCustomPlan = isSubscription && fields.plan.value === 'custom';
    byId('customPlanField').hidden = !isCustomPlan;
    fields.customPlan.disabled = !isCustomPlan;
    fields.customPlan.required = isCustomPlan;
  }

  function applyTermAndDuration({ byId, fields }, isSubscription) {
    const isCalendar = fields.term.value === 'calendar';
    const isCustomUnit = isSubscription && !isCalendar && fields.unit.value === 'custom';

    byId('durationFields').hidden = isCalendar;
    byId('endDateField').hidden = !isCalendar;
    fields.duration.disabled = !isSubscription || isCalendar;
    fields.duration.required = isSubscription && !isCalendar;
    fields.unit.disabled = !isSubscription || isCalendar;

    byId('customUnitFields').hidden = !isCustomUnit;
    setDisabled([fields.unitName, fields.unitDays], !isCustomUnit);
    fields.unitName.required = fields.unitDays.required = isCustomUnit;

    fields.endDate.disabled = !isSubscription || !isCalendar;
    fields.endDate.required = isSubscription && isCalendar;
    fields.endDate.min = fields.date.value;

    return isCalendar;
  }

  function updateLabelsAndPreviews(ctx, { isStock, isSubscription, isCalendar }) {
    const { byId, fields, t, endDate, durationFromForm, profit, payment, money } = ctx;
    byId('titleLabel').textContent = isSubscription ? t('اسم الخدمة (اختياري)') : t('عنوان المهمة');
    byId('dateLabel').textContent = isSubscription ? t('تاريخ التفعيل') : t('تاريخ المهمة');

    const end = isSubscription && endDate({
      date: fields.date.value,
      endDate: isCalendar ? fields.endDate.value : '',
      ...durationFromForm()
    });
    byId('expiryPreview').textContent = end && end > fields.date.value ? t('ينتهي في {date}', { date: end }) : '';
    byId('pricingTitle').textContent = isStock ? t('تكلفة الشراء') : t('البيع والدفعات');

    const currency = fields.currency.value.trim();
    const margin = profit({ salePrice: fields.salePrice.value, wholesale: fields.wholesale.value });
    byId('profitPreview').textContent = money(margin, currency) || '—';
    const amounts = payment({ amount: fields.amount.value, salePrice: fields.salePrice.value, paid: fields.paid.value });
    byId('duePreview').textContent = amounts ? money(amounts.due, currency) : '—';
  }

  function applyActivationVariant({ byId, fields, t }, isSubscription) {
    const isInviteOnly = isSubscription && fields.activationType?.value === 'invite';
    const passWrap = byId('passwordField');
    if (passWrap) passWrap.hidden = isInviteOnly;
    if (fields.password) fields.password.disabled = !isSubscription || isInviteOnly;
    const emailLbl = byId('emailFieldLabel');
    if (emailLbl) {
      emailLbl.textContent = isInviteOnly ? t('إيميل العميل للتفعيل (دعوة)') : t('إيميل التفعيل');
    }
  }

  function updateEditorFields(ctx) {
    const mode = ctx.fields.type.value;
    const { isStock, isSubscription } = applyModeVisibility(ctx, mode);
    applyPlanVariant(ctx, isSubscription);
    applyActivationVariant(ctx, isSubscription);
    const isCalendar = applyTermAndDuration(ctx, isSubscription);
    updateLabelsAndPreviews(ctx, { isStock, isSubscription, isCalendar });
  }

  globalScope.DafterEditorFields = {
    updateEditorFields
  };
})(typeof window !== 'undefined' ? window : globalThis);
