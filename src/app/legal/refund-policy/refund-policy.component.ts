import { Component, OnInit } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { LegalPageWrapperComponent } from '../legal-page-wrapper.component';

@Component({
  selector: 'app-refund-policy',
  standalone: true,
  imports: [LegalPageWrapperComponent, RouterLink],
  templateUrl: './refund-policy.component.html',
  styleUrls: []
})
export class RefundPolicyComponent implements OnInit {
  constructor(private meta: Meta, private title: Title) {}
  ngOnInit() {
    this.title.setTitle('Refund Policy | TrendStarz');
    this.meta.updateTag({ name: 'description', content: 'Read the refund policy for TrendStarz Premium plans and campaign payments.' });
  }
}
