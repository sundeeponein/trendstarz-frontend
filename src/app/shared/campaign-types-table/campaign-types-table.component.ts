import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { PlanLimit } from '../plans.service';
import { CampaignTypeSection, campaignTypeSections } from './campaign-types.util';

/** "Campaign types" table, shared by the Premium page and the public Plans page. */
@Component({
  selector: 'app-campaign-types-table',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './campaign-types-table.component.html',
  styleUrls: ['./campaign-types-table.component.scss'],
})
export class CampaignTypesTableComponent {
  @Input() role = 'brand';
  @Input() freeLimits: PlanLimit[] | null | undefined = null;
  @Input() premiumLimits: PlanLimit[] | null | undefined = null;
  /** Line under the table, e.g. what TrendStarz charges. */
  @Input() note = '';

  get sections(): CampaignTypeSection[] {
    return campaignTypeSections(this.role, this.freeLimits, this.premiumLimits);
  }
}
