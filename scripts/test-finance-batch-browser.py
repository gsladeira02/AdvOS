from playwright.sync_api import sync_playwright, expect
import os

origin = 'http://127.0.0.1:3112'
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, channel=os.environ.get('ADVOS_PLAYWRIGHT_CHANNEL') or None, executable_path=os.environ.get('ADVOS_PLAYWRIGHT_EXECUTABLE') or None, args=['--no-sandbox','--disable-dev-shm-usage'])
    for width,height in [(1280,800),(390,740)]:
        page = browser.new_page(viewport={'width':width,'height':height}, service_workers='block')
        sent,errors=[],[]
        page.on('pageerror',lambda error:errors.append(str(error)))
        def mock_send(route):
            body=route.request.post_data_json
            sent.append(body)
            assert body['requestId'] and body['finance_charge']['snapshot']
            route.fulfill(json={'ok':True})
        page.route('**/api/whatsapp/send',mock_send)
        page.goto(origin+'/desktop-test/finance-batch')
        page.get_by_role('button',name='Cobrar todos atrasados').click()
        dialog=page.get_by_role('dialog',name='Cobrar todos atrasados')
        expect(dialog).to_be_visible()
        expect(dialog.get_by_text('2 de 3 selecionada(s)')).to_be_visible()
        expect(dialog.get_by_text('Cliente sem WhatsApp válido.')).to_be_visible()
        expect(dialog.get_by_text('Fábio')).to_have_count(0)
        expect(dialog.get_by_text('Gabi')).to_have_count(0)
        dialog.get_by_role('button',name='Data específica').click()
        dialog.get_by_label('Data de vencimento',exact=True).fill('2026-12-31')
        expect(dialog.get_by_text('1 de 2 selecionada(s)')).to_be_visible()
        dialog.get_by_role('button',name='Período',exact=True).click()
        dialog.get_by_label('Data inicial',exact=True).fill('2026-12-01')
        dialog.get_by_label('Data final',exact=True).fill('2026-12-31')
        expect(dialog.get_by_text('2 de 3 selecionada(s)')).to_be_visible()
        dialog.get_by_role('button',name='Desmarcar todas').click()
        expect(dialog.get_by_role('button',name='Revisar envio (0)')).to_be_disabled()
        dialog.get_by_role('button',name='Selecionar todas disponíveis').click()
        dialog.get_by_role('button',name='Revisar envio (2)').click()
        expect(dialog.get_by_role('button',name='Confirmar 2 envio(s)')).to_be_in_viewport()
        assert not sent
        dialog.get_by_role('button',name='Confirmar 2 envio(s)').click()
        expect(dialog.get_by_text('Aceitas pela Meta: 2')).to_be_visible(timeout=15000)
        assert len(sent)==2 and {r['finance_charge']['installmentId'] for r in sent}=={'a','b'}
        assert all(r['finance_charge']['kind']=='overdue' for r in sent)
        dialog.get_by_role('button',name='Concluir').click()
        page.get_by_role('button',name='Enviar lembrete de pagamento para todos').click()
        dialog=page.get_by_role('dialog',name='Enviar lembrete de pagamento para todos')
        expect(dialog.get_by_text('2 de 2 selecionada(s)')).to_be_visible()
        expect(dialog.get_by_text('Ana',exact=True)).to_have_count(0)
        dialog.get_by_role('button',name='Revisar envio (2)').click()
        assert len(sent)==2
        dialog.get_by_role('button',name='Fechar envio coletivo').click()
        expect(dialog).to_have_count(0)
        assert not errors,errors
        page.close()
        print('PASS bulk reminder and overdue selection, confirmation and mock send',width,height,flush=True)
    browser.close()
